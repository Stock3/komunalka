/* Tests for the SETTINGS block of index.html: every settings mutator (add, rename, reorder, disable, re-enable, delete),
   blocked deletes when months[] references the item, type change blocked by data, the tariff before/after diff,
   meter replacement with and without oldEnd, first-run stage(), copying services between addresses, and validate() on every result.
   Run: node tests/settings.test.js
   All fixtures are synthetic: round numbers, fake ids, no real addresses, readings, amounts or accounts. */
"use strict";
var vm = require("vm");
var assert = require("assert");
var blocks = require("../tools/blocks");
var fake = require("./fake-github");

var lib = blocks.load(), CALC = lib.CALC, DATA = lib.DATA, S = lib.SETTINGS;

/* ---- tiny async runner ---- */
var tests = [], passed = 0, failed = 0;
function test(name, fn){tests.push({name:name, fn:fn});}
var eq = assert.strictEqual, deq = assert.deepStrictEqual;
function ok(v, msg){assert.ok(v, msg);}
function clone(o){return JSON.parse(JSON.stringify(o));}
var TODAY = "2026-12";

/* ---- synthetic data ---- */
function fixture(){
  return {v:1, extra:{keep:"невідоме поле"}, addresses:[
    {id:"a1", name:"Тестова адреса", archived:false, note:"залишити",
      services:[
        {id:"rent", name:"Оренда", type:"fixed", from:"2024-01", tariffs:[{from:"2024-01", price:1000}]},
        {id:"el", name:"Світло", type:"meter", unit:"кВт·год", acc:"TEST-000", from:"2024-01",
          tariffs:[{from:"2024-01", price:{day:4, night:2}}],
          regs:[
            {id:"day", name:"День", from:"2024-01", starts:[{from:"2024-01", start:100}]},
            {id:"night", name:"Ніч", from:"2024-01", starts:[{from:"2024-01", start:50}]}
          ]},
        {id:"w", name:"Вода", type:"meter", unit:"м³", from:"2024-01", tariffs:[{from:"2024-01", price:30}],
          regs:[{id:"cold", name:"Холодна", from:"2024-01", starts:[{from:"2024-01", start:10}]}]},
        {id:"net", name:"Інтернет", type:"manual", from:"2024-01"},
        {id:"tv", name:"Телебачення", type:"fixed", from:"2024-01", tariffs:[{from:"2024-01", price:100}]},
        {id:"new", name:"Нова", type:"fixed", from:"2025-01", tariffs:[{from:"2025-01", price:50}]}
      ],
      months:[
        {m:"2024-01", r:{el:{day:110, night:55}, w:{cold:11}}, man:{net:200}, bill:{rent:1000}, memo:"невідоме поле місяця"},
        {m:"2024-02", r:{el:{day:120, night:60}, w:{cold:12}}, man:{net:200}},
        {m:"2024-03", r:{el:{day:130, night:65}, w:{cold:13}}, man:{net:200}, bill:{new:50}}
      ]},
    {id:"a2", name:"Друга адреса", archived:false, services:[], months:[]}
  ]};
}
function A(d, id){return d.addresses.filter(function(a){return a.id === (id || "a1");})[0];}
function svc(d, sid, aid){return A(d, aid).services.filter(function(s){return s.id === sid;})[0];}
function reg(d, sid, rid){return svc(d, sid).regs.filter(function(r){return r.id === rid;})[0];}
function ids(arr){return arr.map(function(x){return x.id;});}
function valid(d){deq(DATA.validate(d), []);}
function total(d, m){return CALC.calcMonth(A(d), m).total;}
/* the mutator throws with a message matching re, and the data is untouched */
function refuses(fn, re){
  var d = fixture(), before = clone(d);
  assert.throws(function(){fn(d);}, function(e){return re.test(e.message);});
  return {d:d, before:before};
}
function mkStore(srv){return DATA.store({owner:"test-owner", repo:"test-repo", token:"TEST-TOKEN", fetch:srv.fetch});}

console.log("settings.test.js");

test("fixture is valid and has the expected totals", function(){
  var d = fixture();
  valid(d);
  eq(total(d, "2024-01"), 138000); // 1000 + 4*10 + 2*5 + 30*1 + 200 + 100
});

/* ---- addresses ---- */
test("address: add (first free id, trimmed name), rename, empty name refused", function(){
  var d = fixture();
  eq(S.addAddress(d, "  Нова   адреса "), "a3");
  deq(A(d, "a3"), {id:"a3", name:"Нова адреса", archived:false, services:[], months:[]});
  valid(d);
  S.renameAddress(d, "a3", "Інша");eq(A(d, "a3").name, "Інша");valid(d);
  assert.throws(function(){S.renameAddress(d, "a3", "  ");}, /Вкажіть назву/);
  assert.throws(function(){S.renameAddress(d, "nope", "X");}, /Адресу не знайдено/);
});
test("address: archive and unarchive", function(){
  var d = fixture();
  S.archiveAddress(d, "a1", true);eq(A(d).archived, true);valid(d);
  S.archiveAddress(d, "a1", false);eq(A(d).archived, false);valid(d);
});
test("address: reorder with up/down, edges refused", function(){
  var d = fixture();
  S.moveAddress(d, "a2", -1);deq(ids(d.addresses), ["a2", "a1"]);valid(d);
  S.moveAddress(d, "a2", 1);deq(ids(d.addresses), ["a1", "a2"]);
  assert.throws(function(){S.moveAddress(d, "a1", -1);}, /пересунути/);
  assert.throws(function(){S.moveAddress(d, "a2", 1);}, /пересунути/);
});
test("address: delete only without month data, otherwise only archive", function(){
  var r = refuses(function(d){S.deleteAddress(d, "a1");}, /має дані за 3 міс\. \(2024-01 – 2024-03\).*архівувати/);
  deq(r.d, r.before);
  var d = fixture();
  S.deleteAddress(d, "a2");deq(ids(d.addresses), ["a1"]);valid(d);
  /* a month holding only an unknown field still counts as data */
  d = fixture();A(d, "a2").months.push({m:"2024-01", memo:"x"});
  assert.throws(function(){S.deleteAddress(d, "a2");}, /архівувати/);
});

/* ---- services ---- */
test("service: add fixed, meter and manual", function(){
  var d = fixture();
  eq(S.addService(d, "a2", {name:"Оренда", type:"fixed", from:"2025-01", price:"1 000,5"}), "s1");
  deq(svc(d, "s1", "a2"), {id:"s1", name:"Оренда", type:"fixed", from:"2025-01", tariffs:[{from:"2025-01", price:1000.5}]});
  eq(S.addService(d, "a2", {name:"Газ", type:"meter", unit:"м³", acc:"TEST-000", from:"2025-01", price:"10", start:"0"}), "s2");
  deq(svc(d, "s2", "a2"), {id:"s2", name:"Газ", type:"meter", unit:"м³", acc:"TEST-000", from:"2025-01",
    tariffs:[{from:"2025-01", price:10}], regs:[{id:"r1", name:"Лічильник", from:"2025-01", starts:[{from:"2025-01", start:0}]}]});
  eq(S.addService(d, "a2", {name:"Інтернет", type:"manual", unit:"", from:"2025-01", price:"5"}), "s3");
  deq(svc(d, "s3", "a2"), {id:"s3", name:"Інтернет", type:"manual", from:"2025-01"});
  valid(d);
});
test("service: add refuses missing type, month, price or start", function(){
  var d = fixture();
  assert.throws(function(){S.addService(d, "a2", {name:"X", from:"2025-01", price:1});}, /тип/);
  assert.throws(function(){S.addService(d, "a2", {name:"X", type:"fixed", from:"2025-1", price:1});}, /РРРР-ММ/);
  assert.throws(function(){S.addService(d, "a2", {name:"X", type:"fixed", from:"2025-01"});}, /Вкажіть ціну/);
  assert.throws(function(){S.addService(d, "a2", {name:"X", type:"fixed", from:"2025-01", price:"-1"});}, /відʼємною/);
  assert.throws(function(){S.addService(d, "a2", {name:"X", type:"meter", from:"2025-01", price:1});}, /початковий показник/);
  eq(A(d, "a2").services.length, 0);
});
test("service: edit name, unit, account; empty unit or account removes it", function(){
  var d = fixture();
  S.editService(d, "a1", "el", {name:"Електрика", unit:"", acc:" TEST-001 "});
  var s = svc(d, "el");
  eq(s.name, "Електрика");eq("unit" in s, false);eq(s.acc, "TEST-001");
  S.editService(d, "a1", "el", {acc:""});eq("acc" in s, false);
  valid(d);
});
test("service: optional (manual only) — add, switch on and off, impact on past months, dropped on type change", function(){
  var d = fixture();
  eq(S.addService(d, "a2", {name:"Інтернет", type:"manual", from:"2025-01", optional:true}), "s1");
  eq(svc(d, "s1", "a2").optional, true);
  S.addService(d, "a2", {name:"Оренда", type:"fixed", from:"2025-01", price:"10", optional:true});
  eq("optional" in svc(d, "s2", "a2"), false, "only a manual service can be optional");
  valid(d);
  /* switching it on completes a past month that has no amount */
  d = fixture();delete A(d).months[1].man;
  var p = S.plan(d, function(x){S.editService(x, "a1", "net", {optional:true});}, "2024-06");
  eq(p.ok, true);
  deq(p.impact.map(function(x){return x.m + " " + x.statusBefore + " → " + x.statusAfter;}), ["2024-02 не заповнено → готово"]);
  S.editService(d, "a1", "net", {optional:true});
  eq(svc(d, "net").optional, true);eq(total(d, "2024-02"), 138000 - 20000);
  valid(d);
  S.editService(d, "a1", "net", {optional:false});
  eq("optional" in svc(d, "net"), false);eq(total(d, "2024-02"), null);
  refuses(function(x){S.editService(x, "a1", "rent", {optional:true});}, /лише послуга, суму якої вносите вручну/);
  S.editService(d, "a1", "rent", {optional:false}); // switching off is harmless on any type
  /* a type change away from manual drops the flag */
  d = fixture();
  S.addService(d, "a2", {name:"Інтернет", type:"manual", from:"2025-01", optional:true});
  S.setServiceType(d, "a2", "s1", "fixed", {price:"100"});
  eq("optional" in svc(d, "s1", "a2"), false);
  valid(d);
});
test("service: moving the start earlier carries the first tariff and meters; later than data is blocked", function(){
  var d = fixture();
  S.editService(d, "a1", "el", {from:"2023-06"});
  var s = svc(d, "el");
  eq(s.from, "2023-06");eq(s.tariffs[0].from, "2023-06");
  eq(reg(d, "el", "day").from, "2023-06");eq(reg(d, "el", "day").starts[0].from, "2023-06");
  valid(d);
  var p = S.plan(fixture(), function(x){S.editService(x, "a1", "el", {from:"2024-02"});}, TODAY);
  eq(p.ok, false);ok(p.problems.some(function(t){return /поза періодом її дії/.test(t);}), p.problems.join("\n"));
  assert.throws(function(){S.guard(function(x){S.editService(x, "a1", "el", {from:"2024-02"});})(fixture());},
    function(e){return e.kind === "invalid" && /поза періодом/.test(e.message);});
});
test("service: type change only while it has no month data", function(){
  refuses(function(d){S.setServiceType(d, "a1", "el", "fixed", {price:1});}, /лише поки в неї немає даних \(є за 3 міс\./);
  refuses(function(d){S.setServiceType(d, "a1", "rent", "manual");}, /немає даних/); // a bill is data too
  var d = fixture();
  S.setServiceType(d, "a1", "tv", "meter", {start:"5", regName:"Основний"});
  var s = svc(d, "tv");
  eq(s.type, "meter");deq(s.tariffs, [{from:"2024-01", price:100}]); // a shared price works for a meter too
  deq(s.regs, [{id:"r1", name:"Основний", from:"2024-01", starts:[{from:"2024-01", start:5}]}]);
  valid(d);
  S.setServiceType(d, "a1", "tv", "manual");
  deq(svc(d, "tv"), {id:"tv", name:"Телебачення", type:"manual", from:"2024-01"});
  valid(d);
  assert.throws(function(){S.setServiceType(d, "a1", "tv", "fixed");}, /Вкажіть ціну/);
  S.setServiceType(d, "a1", "tv", "fixed", {price:"7,5"});
  deq(svc(d, "tv").tariffs, [{from:"2024-01", price:7.5}]);eq("regs" in svc(d, "tv"), false);
  valid(d);
});
test("service: disable from a month and re-enable; nothing before that month changes", function(){
  var d = fixture(), before = clone(d);
  S.disableService(d, "a1", "tv", "2024-04");
  eq(svc(d, "tv").to, "2024-04");valid(d);
  deq(S.impact(before, d, TODAY), []);
  S.enableService(d, "a1", "tv");eq("to" in svc(d, "tv"), false);valid(d);
  assert.throws(function(){S.disableService(d, "a1", "tv", "2024-01");}, /пізніше за початок/);
  /* switching off while later months still hold readings would orphan them: blocked */
  var p = S.plan(fixture(), function(x){S.disableService(x, "a1", "el", "2024-03");}, TODAY);
  eq(p.ok, false);ok(p.problems.length > 0);
  eq(S.afterUse(A(fixture()), "el"), "2024-04");
});
test("service: delete only when months[] does not reference it", function(){
  refuses(function(d){S.deleteService(d, "a1", "el");}, /має дані за 3 міс\..*вимкнути з місяця/);
  refuses(function(d){S.deleteService(d, "a1", "new");}, /має дані за 1 міс\. \(2024-03\)/); // only a bill
  var d = fixture(), before = clone(d);
  S.deleteService(d, "a1", "tv");
  deq(ids(A(d).services), ["rent", "el", "w", "net", "new"]);valid(d);
  /* a fixed service still counted in past totals: the diff shows it, so the UI asks first */
  var imp = S.impact(before, d, TODAY);
  deq(imp.map(function(x){return [x.m, x.delta, x.past];}), [["2024-01", -10000, true], ["2024-02", -10000, true], ["2024-03", -10000, true]]);
});
test("service: reorder", function(){
  var d = fixture();
  S.moveService(d, "a1", "el", -1);deq(ids(A(d).services).slice(0, 2), ["el", "rent"]);
  S.moveService(d, "a1", "el", 1);deq(ids(A(d).services).slice(0, 2), ["rent", "el"]);
  assert.throws(function(){S.moveService(d, "a1", "new", 1);}, /пересунути/);
  valid(d);
});

/* ---- meters (regs) ---- */
test("meter: add asks for start month and starting reading; per-meter tariffs get its price", function(){
  var d = fixture();
  assert.throws(function(){S.addReg(d, "a1", "el", {name:"Пік", from:"2024-04", start:0});}, /Вкажіть ціну для «Пік»/);
  eq(S.addReg(d, "a1", "el", {name:"Пік", from:"2024-04", start:"0", price:"6"}), "r3");
  deq(reg(d, "el", "r3"), {id:"r3", name:"Пік", from:"2024-04", starts:[{from:"2024-04", start:0}]});
  deq(svc(d, "el").tariffs[0].price, {day:4, night:2, r3:6});
  valid(d);
  eq(S.addReg(d, "a1", "w", {name:"Гаряча", from:"2024-04", start:"20"}), "r2"); // shared price: none needed
  valid(d);
  assert.throws(function(){S.addReg(d, "a1", "w", {name:"X", from:"2023-12", start:0});}, /раніше за послугу/);
  assert.throws(function(){S.addReg(d, "a1", "rent", {name:"X", from:"2024-04", start:0});}, /не має лічильників/);
});
test("meter: rename, reorder, disable from a month, re-enable", function(){
  var d = fixture();
  S.renameReg(d, "a1", "el", "night", "Нічний");eq(reg(d, "el", "night").name, "Нічний");
  S.moveReg(d, "a1", "el", "night", -1);deq(ids(svc(d, "el").regs), ["night", "day"]);
  valid(d);
  S.disableReg(d, "a1", "el", "night", "2024-04");eq(reg(d, "el", "night").to, "2024-04");valid(d);
  S.enableReg(d, "a1", "el", "night");eq("to" in reg(d, "el", "night"), false);valid(d);
  var p = S.plan(fixture(), function(x){S.disableReg(x, "a1", "el", "night", "2024-02");}, TODAY);
  eq(p.ok, false);ok(p.problems.some(function(t){return /поза періодом його дії/.test(t);}), p.problems.join("\n"));
});
test("meter: delete only without readings; its per-meter prices go too", function(){
  refuses(function(d){S.deleteReg(d, "a1", "el", "day");}, /має показники за 3 міс\..*вимкнути з місяця/);
  var d = fixture();
  S.addReg(d, "a1", "el", {name:"Пік", from:"2024-04", start:0, price:6});
  S.deleteReg(d, "a1", "el", "r3");
  deq(ids(svc(d, "el").regs), ["day", "night"]);deq(svc(d, "el").tariffs[0].price, {day:4, night:2});
  valid(d);
  /* the last meter of a service cannot go: validate() flags it */
  d = fixture();
  A(d).months.forEach(function(mo){delete mo.r.w;});
  var p = S.plan(d, function(x){S.deleteReg(x, "a1", "w", "cold");}, TODAY);
  eq(p.ok, false);ok(/немає жодного лічильника/.test(p.problems.join(" ")));
});

/* ---- tariffs ---- */
test("tariff: a new tariff from a future month changes no past month", function(){
  var d = fixture();
  var p = S.plan(d, function(x){S.setTariff(x, "a1", "rent", null, {from:"2027-01", price:"1 100"});}, TODAY);
  eq(p.ok, true);deq(p.impact, []);eq(p.past, false);
  deq(svc(p.data, "rent").tariffs, [{from:"2024-01", price:1000}, {from:"2027-01", price:1100}]);
  valid(p.data);
  deq(d, fixture()); // the dry run left the data alone
});
test("tariff: a change reaching back shows every changed month, before → after, and flags the past", function(){
  var p = S.plan(fixture(), function(x){S.setTariff(x, "a1", "rent", null, {from:"2024-02", price:1100});}, TODAY);
  eq(p.ok, true);eq(p.past, true);
  deq(p.impact.map(function(x){return [x.addr, x.m, x.before, x.after, x.delta, x.past];}),
    [["a1", "2024-02", 138000, 148000, 10000, true], ["a1", "2024-03", 138000, 148000, 10000, true]]);
  /* the same month counts as past only before today */
  p = S.plan(fixture(), function(x){S.setTariff(x, "a1", "rent", null, {from:"2024-03", price:1100});}, "2024-03");
  eq(p.impact.length, 1);eq(p.past, false);
});
test("tariff: edit price and month, per-meter prices, delete", function(){
  var d = fixture();
  S.setTariff(d, "a1", "el", null, {from:"2025-01", price:{day:"5", night:"2,5"}});
  S.setTariff(d, "a1", "el", "2025-01", {from:"2024-12", price:{day:"5,5", night:"3"}});
  deq(svc(d, "el").tariffs, [{from:"2024-01", price:{day:4, night:2}}, {from:"2024-12", price:{day:5.5, night:3}}]);
  valid(d);
  S.setTariff(d, "a1", "el", "2024-12", {from:"2024-12", price:"3"}); // to a shared price
  deq(svc(d, "el").tariffs[1], {from:"2024-12", price:3});valid(d);
  S.deleteTariff(d, "a1", "el", "2024-12");
  deq(svc(d, "el").tariffs, [{from:"2024-01", price:{day:4, night:2}}]);valid(d);
});
test("tariff: refused or blocked when it would break the data", function(){
  var d = fixture();
  assert.throws(function(){S.setTariff(d, "a1", "rent", null, {from:"2024-01", price:1});}, /уже є/);
  assert.throws(function(){S.setTariff(d, "a1", "rent", null, {from:"2025-01"});}, /Вкажіть ціну/);
  assert.throws(function(){S.setTariff(d, "a1", "rent", null, {from:"2025-01", price:{day:1}});}, /лише в послузі за лічильником/);
  assert.throws(function(){S.setTariff(d, "a1", "net", null, {from:"2025-01", price:1});}, /не має тарифів/);
  assert.throws(function(){S.setTariff(d, "a1", "el", null, {from:"2025-01", price:{day:"", night:""}});}, /Вкажіть ціни/);
  assert.throws(function(){S.deleteTariff(d, "a1", "rent", "2030-01");}, /не знайдено/);
  /* a per-meter tariff without a price for an active meter */
  var p = S.plan(d, function(x){S.setTariff(x, "a1", "el", null, {from:"2025-01", price:{day:5}});}, TODAY);
  eq(p.ok, false);ok(/немає ціни для лічильника «Ніч»/.test(p.problems.join(" ")));
  /* deleting the only tariff, or the one that covers the start */
  p = S.plan(d, function(x){S.deleteTariff(x, "a1", "rent", "2024-01");}, TODAY);
  eq(p.ok, false);ok(/немає жодного тарифу/.test(p.problems.join(" ")));
  deq(d, fixture());
});
test("tariff: meters a tariff applies to", function(){
  var d = fixture();
  S.disableReg(d, "a1", "el", "night", "2024-06");
  S.setTariff(d, "a1", "el", null, {from:"2025-01", price:{day:5}});
  valid(d);
  deq(ids(S.tariffRegs(svc(d, "el"), "2024-01")), ["day", "night"]);
  deq(ids(S.tariffRegs(svc(d, "el"), "2025-01")), ["day"]);
  deq(ids(S.tariffRegs(svc(d, "el"), "2024-07", "2025-01")), ["day"]); // editing the 2025-01 one: no next tariff
  eq(S.priceText(svc(d, "el").tariffs[0], svc(d, "el")), "День 4 · Ніч 2");
  eq(S.priceText({from:"2024-01", price:"12.5"}), "12,5");
});

/* ---- meter replacement ---- */
test("replacement with oldEnd: the month charges the old meter's remainder and the new one", function(){
  var d = fixture();
  S.replaceMeter(d, "a1", "el", "day", {m:"2024-04", start:"0", oldEnd:"135"});
  deq(reg(d, "el", "day").starts, [{from:"2024-01", start:100}, {from:"2024-04", start:0, oldEnd:135}]);
  valid(d);
  var pv = S.replacePreview(A(d), "el", "day", "2024-04");
  eq(pv.assumed, true); // no reading for 2024-04 yet: the new start stands in
  deq(pv.lines.map(function(l){return [l.kind, l.prev, l.cur, l.cons, l.amount];}), [["meter", "0", "0", "0", 0], ["old", "130", "135", "5", 2000]]);
  deq(pv.issues, []);
  A(d).months.push({m:"2024-04", r:{el:{day:7, night:70}, w:{cold:14}}, man:{net:200}});
  valid(d);
  pv = S.replacePreview(A(d), "el", "day", "2024-04");
  eq(pv.assumed, false);
  deq(pv.lines.map(function(l){return [l.kind, l.cons, l.amount];}), [["meter", "7", 2800], ["old", "5", 2000]]);
  eq(total(d, "2024-04"), 138000 + 2800 + 2000 - 4000);
});
test("replacement without oldEnd: the old meter's remainder is not charged", function(){
  var d = fixture();
  S.replaceMeter(d, "a1", "el", "day", {m:"2024-04", start:"0", oldEnd:""});
  deq(reg(d, "el", "day").starts[1], {from:"2024-04", start:0});
  valid(d);
  var pv = S.replacePreview(A(d), "el", "day", "2024-04");
  deq(pv.lines.map(function(l){return l.kind;}), ["meter"]);
});
test("replacement: in the past it shows the changed months; refused when it makes no sense", function(){
  var p = S.plan(fixture(), function(x){S.replaceMeter(x, "a1", "el", "day", {m:"2024-03", start:"0", oldEnd:"125"});}, TODAY);
  eq(p.ok, true);eq(p.past, true);
  deq(p.impact.map(function(x){return [x.m, x.statusAfter];}), [["2024-03", CALC.STATUS.OK]]);
  eq(p.impact[0].delta, 4 * (130 + 5) * 100 - 4 * 10 * 100); // new meter 0→130, old 120→125, instead of 120→130
  var d = fixture();
  assert.throws(function(){S.replaceMeter(d, "a1", "el", "day", {m:"2024-01", start:0});}, /пізніше за встановлення/);
  assert.throws(function(){S.replaceMeter(d, "a1", "el", "day", {m:"2024-04"});}, /показник нового лічильника/);
  assert.throws(function(){S.replaceMeter(d, "a1", "el", "day", {m:"2024-04", start:0, oldEnd:"x"});}, /не число/);
  S.replaceMeter(d, "a1", "el", "day", {m:"2024-04", start:0});
  assert.throws(function(){S.replaceMeter(d, "a1", "el", "day", {m:"2024-04", start:0});}, /уже є/);
  S.disableReg(d, "a1", "el", "night", "2024-05");
  assert.throws(function(){S.replaceMeter(d, "a1", "el", "night", {m:"2024-06", start:0});}, /не діє/);
  /* oldEnd below the old meter's last reading: the preview shows the error */
  var e = fixture();
  S.replaceMeter(e, "a1", "el", "day", {m:"2024-04", start:0, oldEnd:120});
  ok(/менший за останній/.test(S.replacePreview(A(e), "el", "day", "2024-04").issues[0].msg));
});

/* ---- the validate() gate ---- */
test("gate: problems that were already there do not block, even after a rename", function(){
  var d = fixture();
  svc(d, "el").tariffs[0].price = {day:4}; // already broken: no price for «Ніч»
  eq(DATA.validate(d).length, 1);
  var p = S.plan(d, function(x){S.renameReg(x, "a1", "el", "night", "Нічний");S.renameAddress(x, "a1", "Перейменована");}, TODAY);
  eq(p.ok, true);deq(p.problems, []);
  eq(DATA.validate(p.data).length, 1);
  ok(/Перейменована.*Нічний/.test(DATA.validate(p.data)[0]));
  var byId = DATA.validate(p.data, {byId:true});
  eq(byId.length, 1);ok(/«a1» › послуга «el» › тариф з 2024-01: немає ціни для лічильника «night»/.test(byId[0]), byId[0]);
});
test("gate: a rule broken in a dry run comes back as an error, not an exception", function(){
  var p = S.plan(fixture(), function(x){S.deleteService(x, "a1", "el");}, TODAY);
  eq(p.ok, false);ok(/вимкнути з місяця/.test(p.error));eq(p.data, null);
});
test("save: a guarded mutator is re-applied to fresh data after a conflict and keeps unknown fields", function(){
  var srv = fake.server(fixture()), st = mkStore(srv), id;
  return st.load().then(function(){
    srv.edit(function(d){d.addresses[0].months[0].bill.rent = 999;}); // another device
    return st.save(S.guard(function(d){id = S.addService(d, "a1", {name:"Газ", type:"fixed", from:"2025-01", price:10});}), "Нова послуга «Газ» · Тестова адреса");
  }).then(function(){
    var d = srv.json();
    eq(fake.methods(srv), "GET PUT GET PUT");
    eq(id, "s7");eq(svc(d, "s7").name, "Газ");
    eq(A(d).months[0].bill.rent, 999);eq(d.extra.keep, "невідоме поле");eq(A(d).note, "залишити");eq(A(d).months[0].memo, "невідоме поле місяця");
    valid(d);
    eq(srv.log[3].body.message, "Нова послуга «Газ» · Тестова адреса");
  });
});
test("save: the guard refuses a change that would introduce problems; nothing is written", function(){
  var srv = fake.server(fixture()), st = mkStore(srv);
  return st.load().then(function(){
    return st.save(S.guard(function(d){S.disableService(d, "a1", "el", "2024-02");}), "x");
  }).then(function(){throw new Error("should not save");}, function(e){
    eq(e.kind, "invalid");ok(/поза періодом/.test(e.message));
    eq(fake.methods(srv), "GET");
    deq(srv.json(), fixture());
  });
});
test("messages, usage and reference spans", function(){
  eq(S.message("Тариф «Газ» з 2027-01", {name:"Квартира"}), "Тариф «Газ» з 2027-01 · Квартира");
  eq(S.message("Нова адреса «X»"), "Нова адреса «X»");
  var a = A(fixture());
  deq(S.usage(a), ["2024-01", "2024-02", "2024-03"]);
  deq(S.usage(a, "new"), ["2024-03"]);deq(S.usage(a, "tv"), []);
  deq(S.usage(a, "el", "day"), ["2024-01", "2024-02", "2024-03"]);
  eq(S.span(["2024-03"]), "1 міс. (2024-03)");
});

/* ---- first run ---- */
test("stage: no address -> address; no services -> services; no month data -> month; then null", function(){
  eq(S.stage({v:1, addresses:[]}), "address");
  eq(S.stage(DATA.empty()), "address");
  eq(S.stage({v:1}), "address");eq(S.stage(null), "address");
  var d = DATA.empty(), id = S.addAddress(d, "Тестова адреса");
  eq(S.stage(d, id), "services");eq(S.stage(d), "services"); // no id: the first address
  S.addService(d, id, {name:"Оренда", type:"fixed", from:"2026-12", price:"1000"});
  eq(S.stage(d, id), "month");
  valid(d);
  d.addresses[0].months.push({m:"2026-12"});
  eq(S.stage(d, id), "month", "a month with no values is not data yet");
  d.addresses[0].months[0].man = {};
  eq(S.stage(d, id), null);
  var f = fixture();
  eq(S.stage(f, "a1"), null);eq(S.stage(f, "a2"), "services");eq(S.stage(f, "nope"), null); // unknown id: the first address
});

/* ---- copying services from another address ---- */
/* the fixture's first address with a tariff history, a switched-off service and meter, a meter replacement and an optional service */
function copyFixture(){
  var d = fixture(), a = A(d);
  svc(d, "el").tariffs.push({from:"2025-06", price:{day:5, night:"2,5"}});
  svc(d, "w").regs.push({id:"hot", name:"Гаряча", from:"2024-01", to:"2025-01", starts:[{from:"2024-01", start:5}]});
  svc(d, "w").regs[0].starts.push({from:"2024-06", start:0, oldEnd:15});
  svc(d, "w").tariffs.push({from:"2026-01", price:35});
  svc(d, "tv").to = "2025-01";
  a.services.push({id:"opt", name:"Домофон", type:"manual", optional:true, acc:"TEST-000", from:"2024-01", secret:"невідоме поле послуги"});
  valid(d);
  return d;
}
var STARTS = {el:{day:"1000", night:"500,5"}, w:{cold:20}};
test("copy: types, units, order, tariffs, optional and meters; no months, no acc, no replacements", function(){
  var d = copyFixture(), src = clone(A(d));
  var r = S.copyServices(d, "a1", "a2", {from:"2026-12", starts:STARTS});
  var b = A(d, "a2");
  deq(r, {ids:["rent", "el", "w", "net", "new", "opt"], skipped:[]});
  deq(ids(b.services), ["rent", "el", "w", "net", "new", "opt"], "same order, without the switched-off «Телебачення»");
  deq(b.months, [], "months are never copied");
  b.services.forEach(function(s){ok(!("acc" in s), "acc cleared: " + s.id);ok(!("secret" in s), "unknown fields are not copied: " + s.id);});
  deq(svc(d, "rent", "a2"), {id:"rent", name:"Оренда", type:"fixed", from:"2026-12", tariffs:[{from:"2026-12", price:1000}]});
  deq(svc(d, "el", "a2"), {id:"el", name:"Світло", type:"meter", unit:"кВт·год", from:"2026-12",
    tariffs:[{from:"2026-12", price:{day:5, night:"2,5"}}], // the tariff in force at the start, moved to it
    regs:[{id:"day", name:"День", from:"2026-12", starts:[{from:"2026-12", start:1000}]},
      {id:"night", name:"Ніч", from:"2026-12", starts:[{from:"2026-12", start:500.5}]}]});
  deq(svc(d, "w", "a2"), {id:"w", name:"Вода", type:"meter", unit:"м³", from:"2026-12", tariffs:[{from:"2026-12", price:35}],
    regs:[{id:"cold", name:"Холодна", from:"2026-12", starts:[{from:"2026-12", start:20}]}]}, "the switched-off «Гаряча» and the old replacement stay behind");
  deq(svc(d, "net", "a2"), {id:"net", name:"Інтернет", type:"manual", from:"2026-12"});
  deq(svc(d, "opt", "a2"), {id:"opt", name:"Домофон", type:"manual", optional:true, from:"2026-12"});
  deq(A(d), src, "the source address is untouched");
  valid(d);
  /* the new address computes from its own starting readings */
  var c = CALC.calcMonth(b, "2026-12");
  eq(c.status, CALC.STATUS.MISSING);
  b.months.push({m:"2026-12", r:{el:{day:1010, night:"505,5"}, w:{cold:21}}, man:{net:100}});
  eq(CALC.calcMonth(b, "2026-12").total, 100000 + 5000 + 1250 + 3500 + 10000 + 5000); // 1000 + 10×5 + 5×2,5 + 1×35 + 100 + 50
});
test("copy: an earlier start keeps the later tariffs; a service starting later keeps its own start", function(){
  var d = copyFixture();
  S.copyServices(d, "a1", "a2", {from:"2024-03", starts:{el:{day:1, night:2}, w:{cold:3, hot:4}}});
  deq(svc(d, "el", "a2").tariffs, [{from:"2024-03", price:{day:4, night:2}}, {from:"2025-06", price:{day:5, night:"2,5"}}]);
  deq(svc(d, "w", "a2").regs.map(function(r){return [r.id, r.from, r.to || null, r.starts];}),
    [["cold", "2024-03", null, [{from:"2024-03", start:3}]], ["hot", "2024-03", "2025-01", [{from:"2024-03", start:4}]]]);
  eq(svc(d, "tv", "a2").to, "2025-01", "still in force at the start: copied with its end");
  eq(svc(d, "new", "a2").from, "2025-01");
  deq(svc(d, "new", "a2").tariffs, [{from:"2025-01", price:50}]);
  valid(d);
});
test("copy: a starting reading is required for every meter; numbers are checked", function(){
  var d = copyFixture(), before = clone(d);
  assert.throws(function(){S.copyServices(d, "a1", "a2", {from:"2026-12", starts:{el:{day:1}, w:{cold:1}}});}, /початковий показник для «Світло › Ніч»/);
  d = clone(before);
  assert.throws(function(){S.copyServices(d, "a1", "a2", {from:"2026-12", starts:{el:{day:1, night:1}}});}, /початковий показник для «Вода»/);
  d = clone(before);
  assert.throws(function(){S.copyServices(d, "a1", "a2", {from:"2026-12", starts:{el:{day:"abc", night:1}, w:{cold:1}}});}, /не число/);
  d = clone(before);
  assert.throws(function(){S.copyServices(d, "a1", "a2", {from:"2026-12", starts:{el:{day:-1, night:1}, w:{cold:1}}});}, /відʼємним/);
  /* through plan(): an error, nothing changes */
  var p = S.plan(before, function(x){return S.copyServices(x, "a1", "a2", {from:"2026-12"});}, TODAY);
  eq(p.ok, false);ok(/початковий показник/.test(p.error), p.error);
});
test("copy: refused without a month, to the same address, from nothing; names already there are skipped", function(){
  var d = copyFixture();
  assert.throws(function(){S.copyServices(d, "a1", "a2", {from:"2026-13", starts:STARTS});}, /РРРР-ММ/);
  assert.throws(function(){S.copyServices(d, "a1", "a1", {from:"2026-12", starts:STARTS});}, /іншу адресу/);
  assert.throws(function(){S.copyServices(d, "a2", "a1", {from:"2026-12"});}, /не має послуг/);
  assert.throws(function(){S.copyServices(d, "nope", "a2", {from:"2026-12"});}, /Адресу не знайдено/);
  /* the target already has «Світло» and a service with id "rent": the first is skipped, the second gets a new id */
  S.addService(d, "a2", {name:"світло", type:"fixed", from:"2026-12", price:1});
  A(d, "a2").services[0].id = "rent";
  var r = S.copyServices(d, "a1", "a2", {from:"2026-12", starts:{w:{cold:20}}});
  deq(r.skipped, ["Світло"]);
  eq(r.ids.indexOf("rent"), -1);
  deq(A(d, "a2").services.map(function(s){return s.name;}), ["світло", "Оренда", "Вода", "Інтернет", "Нова", "Домофон"]);
  var ids2 = ids(A(d, "a2").services);
  eq(ids2.length, new Set(ids2).size, "ids stay unique");
  valid(d);
  assert.throws(function(){S.copyServices(d, "a1", "a2", {from:"2026-12", starts:STARTS});}, /уже є/);
});
test("copy: per-meter prices of meters left behind are dropped", function(){
  var d = copyFixture();
  svc(d, "el").regs[1].to = "2026-01"; // «Ніч» switched off
  valid(d);
  S.copyServices(d, "a1", "a2", {from:"2026-12", starts:{el:{day:1}, w:{cold:1}}});
  deq(svc(d, "el", "a2").tariffs, [{from:"2026-12", price:{day:5}}]);
  deq(ids(svc(d, "el", "a2").regs), ["day"]);
  valid(d);
});
test("copy: copyPlan and copySources tell the form what to ask", function(){
  var d = copyFixture();
  deq(S.copySources(d, "a2").map(function(a){return a.id;}), ["a1"]);
  deq(S.copySources(d, "a1"), [], "«Друга адреса» has no services");
  deq(S.copySources(d, null).map(function(a){return a.id;}), ["a1"]);
  var p = S.copyPlan(A(d), "2026-12");
  deq(p.map(function(x){return [x.id, x.type, x.from, x.regs.map(function(r){return r.id;})];}),
    [["rent", "fixed", "2026-12", []], ["el", "meter", "2026-12", ["day", "night"]], ["w", "meter", "2026-12", ["cold"]],
     ["net", "manual", "2026-12", []], ["new", "fixed", "2026-12", []], ["opt", "manual", "2026-12", []]]);
  eq(p[5].optional, true);eq(p[3].optional, false);
  deq(p[1].tariff, {from:"2025-06", price:{day:5, night:"2,5"}});eq(p[3].tariff, null);
  deq(S.copyPlan(A(d), "bad"), []);deq(S.copyPlan(null, "2026-12"), []);
});
test("copy: saved with save() and the guard, re-applied after a conflict, message", function(){
  var srv = fake.server(copyFixture()), s = mkStore(srv), msg = S.message("Скопійовано послуги з «Тестова адреса»", A(copyFixture(), "a2"));
  eq(msg, "Скопійовано послуги з «Тестова адреса» · Друга адреса");
  return s.load().then(function(){
    srv.edit(function(x){A(x, "a2").name = "Друга адреса (нова назва)";}); // changed on another device after our load
    return s.save(S.guard(function(x){S.copyServices(x, "a1", "a2", {from:"2026-12", starts:STARTS});}), msg);
  }).then(function(){
    var x = srv.json();
    eq(A(x, "a2").name, "Друга адреса (нова назва)");
    deq(ids(A(x, "a2").services), ["rent", "el", "w", "net", "new", "opt"]);
    eq(srv.log[srv.log.length - 1].body.message, msg);
    valid(x);
  });
});
test("copy: a new address and its copied services in one change", function(){
  var d = copyFixture();
  var p = S.plan(d, function(x){var id = S.addAddress(x, "Третя адреса");S.copyServices(x, "a1", id, {from:"2026-12", starts:STARTS});return id;}, TODAY);
  eq(p.ok, true);eq(p.result, "a3");deq(p.impact, []);
  deq(ids(A(p.data, "a3").services), ["rent", "el", "w", "net", "new", "opt"]);
  eq(S.stage(p.data, "a3"), "month");
});

/* ---- back-filling from the Місяць screen: start a service earlier, extend the first tariff ---- */
function gasFixture(){
  var d = fixture();
  A(d).services.push({id:"gas", name:"Газ", type:"meter", unit:"м³", from:"2024-03", tariffs:[{from:"2024-03", price:10}, {from:"2024-06", price:12}],
    regs:[{id:"g", name:"Лічильник", from:"2024-03", starts:[{from:"2024-03", start:500}, {from:"2024-05", start:0, oldEnd:600}]}]});
  return d;
}
test("start earlier: service, first tariff and meters move back; meters take the new starting reading; replacements untouched", function(){
  var d = gasFixture(), before = clone(d);
  S.startServices(d, "a1", ["gas"], "2024-01", {gas:{g:"480,5"}});
  var s = svc(d, "gas"), r = s.regs[0];
  eq(s.from, "2024-01");
  deq(s.tariffs, [{from:"2024-01", price:10}, {from:"2024-06", price:12}]);
  eq(r.from, "2024-01");
  deq(r.starts, [{from:"2024-01", start:480.5}, {from:"2024-05", start:0, oldEnd:600}]);
  valid(d);
  /* the earlier months already there now include the service (not filled yet); 2024-03 was already waiting for it */
  var p = S.plan(before, function(x){S.startServices(x, "a1", ["gas"], "2024-01", {gas:{g:480}});}, TODAY);
  eq(p.ok, true);
  deq(p.impact.map(function(x){return [x.m, x.statusBefore, x.statusAfter, x.after];}), [["2024-01", "готово", "не заповнено", null], ["2024-02", "готово", "не заповнено", null]]);
});
test("start earlier: several services at once; a fixed one needs no reading; totals change only from that month", function(){
  var p = S.plan(fixture(), function(x){S.startServices(x, "a1", ["new"], "2024-02");}, TODAY), d = gasFixture();
  eq(p.ok, true);
  deq(p.impact.map(function(x){return [x.m, x.delta];}), [["2024-02", 5000], ["2024-03", 5000]]);
  eq(svc(p.data, "new").tariffs[0].from, "2024-02");
  S.startServices(d, "a1", ["new", "gas"], "2024-02", {gas:{g:490}});
  eq(svc(d, "new").from, "2024-02");eq(svc(d, "gas").from, "2024-02");valid(d);
});
test("start earlier: refused without a meter's reading, for a service already running, or with nothing chosen", function(){
  var g = gasFixture(), gb = clone(g);
  assert.throws(function(){S.startServices(g, "a1", ["gas"], "2024-01");}, /Вкажіть початковий показник для «Газ»/);
  eq(S.plan(gb, function(x){S.startServices(x, "a1", ["gas"], "2024-01", {gas:{g:""}});}, TODAY).error, "Вкажіть початковий показник для «Газ».");
  refuses(function(d){S.startServices(d, "a1", ["rent"], "2024-02");}, /уже діє з 2024-01/);
  refuses(function(d){S.startServices(d, "a1", [], "2024-02");}, /Виберіть послугу/);
  refuses(function(d){S.startServices(d, "a1", ["new"], "2024-13");}, /РРРР-ММ/);
  deq(S.startRegs(svc(gasFixture(), "gas")).map(function(r){return r.id;}), ["g"]);
  deq(S.startRegs(svc(fixture(), "rent")), []);
});
test("start earlier: guarded save re-applies to fresh data after a conflict", function(){
  var srv = fake.server(gasFixture()), s = mkStore(srv);
  return s.load().then(function(){
    srv.edit(function(x){A(x).name = "Тестова адреса 2";}); // another device
    return s.save(S.guard(function(x){S.startServices(x, "a1", ["gas"], "2024-01", {gas:{g:480}});}), "Послуга «Газ» з 2024-01 · Тестова адреса");
  }).then(function(saved){
    eq(A(saved).name, "Тестова адреса 2");eq(svc(saved, "gas").from, "2024-01");eq(svc(saved, "gas").regs[0].starts[0].start, 480);
    eq(srv.log[srv.log.length - 1].body.message, "Послуга «Газ» з 2024-01 · Тестова адреса");
  });
});
test("extend tariff: a month before the first tariff gets it; refused when it already applies or for manual", function(){
  var d = fixture();
  svc(d, "tv").tariffs[0].from = "2024-02"; // a month without a tariff
  eq(CALC.calcMonth(A(d), "2024-01").status, "помилка");
  var p = S.plan(d, function(x){S.extendTariff(x, "a1", "tv", "2024-01");}, TODAY);
  eq(p.ok, true);deq(p.problems, []);
  deq(p.impact.map(function(x){return [x.m, x.statusBefore, x.statusAfter];}), [["2024-01", "помилка", "готово"]]);
  S.extendTariff(d, "a1", "tv", "2024-01");
  deq(svc(d, "tv").tariffs, [{from:"2024-01", price:100}]);
  refuses(function(x){S.extendTariff(x, "a1", "tv", "2024-01");}, /уже діє з 2024-01/);
  refuses(function(x){S.extendTariff(x, "a1", "net", "2023-12");}, /не має тарифів/);
});

/* ---- area: the address's m², services priced per m² ---- */
test("area: set (comma allowed), change, clear; refused when not a positive number", function(){
  var d = fixture();
  S.setArea(d, "a1", "62,5");eq(A(d).area, 62.5);valid(d);
  S.setArea(d, "a1", " 48.25 ");eq(A(d).area, 48.25);
  S.setArea(d, "a1", "");ok(!("area" in A(d)));
  refuses(function(x){S.setArea(x, "a1", "0");}, /більшою за 0/);
  refuses(function(x){S.setArea(x, "a1", "-3");}, /відʼємною/);
  refuses(function(x){S.setArea(x, "a1", "abc");}, /не число/);
  refuses(function(x){S.setArea(x, "a9", "10");}, /Адресу не знайдено/);
});
test("area: a service priced per m²; changing the area lists every changed month", function(){
  var d = fixture(), base = total(d, "2024-01");
  S.setArea(d, "a1", 50);
  var id = S.addService(d, "a1", {name:"Квартплата", type:"area", from:"2024-01", price:"10,5", regName:"x", start:"1"});
  var s = svc(d, id);
  deq(s, {id:id, name:"Квартплата", type:"area", from:"2024-01", tariffs:[{from:"2024-01", price:10.5}]});
  valid(d);
  eq(total(d, "2024-01"), base + 52500);
  var p = S.plan(d, function(x){S.setArea(x, "a1", "60");}, TODAY);
  eq(p.ok, true);eq(p.past, true);
  deq(p.impact.map(function(x){return [x.m, x.delta];}), [["2024-01", 10500], ["2024-02", 10500], ["2024-03", 10500]]);
  /* without an area the months become errors (the page then offers to set it) */
  var q = S.plan(d, function(x){S.setArea(x, "a1", "");}, TODAY);
  deq(q.impact.map(function(x){return x.statusAfter;}), ["помилка", "помилка", "помилка"]);
  refuses(function(x){S.setTariff(x, "a1", "rent", null, {from:"2025-01", price:{day:1}});}, /лише в послузі за лічильником/);
});
test("area: type change to and from area (only without data); meters dropped", function(){
  var d = fixture();
  var id = S.addService(d, "a1", {name:"Опалення", type:"meter", from:"2024-01", price:2, start:0});
  S.setServiceType(d, "a1", id, "area", {price:"20"});
  deq(svc(d, id).tariffs, [{from:"2024-01", price:20}]);ok(!("regs" in svc(d, id)));eq(svc(d, id).type, "area");
  S.setServiceType(d, "a1", id, "fixed");
  eq(svc(d, id).type, "fixed");deq(svc(d, id).tariffs, [{from:"2024-01", price:20}]);
  valid(d);
  refuses(function(x){S.setServiceType(x, "a1", "rent", "area", {price:1});}, /лише поки в неї немає даних/);
  eq(S.TYPES.area, "за площею");
});
test("area: copied to another address with its tariffs; the area itself is not copied", function(){
  var d = fixture();
  S.setArea(d, "a1", 50);
  S.addService(d, "a1", {name:"Квартплата", type:"area", from:"2024-01", price:10});
  var out = S.copyServices(d, "a1", "a2", {from:"2026-12", starts:{el:{day:0, night:0}, w:{cold:0}}});
  var c = A(d, "a2").services.filter(function(s){return s.name === "Квартплата";})[0];
  ok(out.ids.indexOf(c.id) >= 0);
  deq(c, {id:c.id, name:"Квартплата", type:"area", from:"2026-12", tariffs:[{from:"2026-12", price:10}]});
  ok(!("area" in A(d, "a2")));
  valid(d);
});

/* ---- block hygiene ---- */
test("SETTINGS block needs no DOM, window or storage globals", function(){
  var sandbox = {};
  var api = vm.runInNewContext("(" + lib.src.SETTINGS + ")", sandbox)(CALC, DATA, lib.ENTRY);
  eq(typeof api.plan, "function");
  deq(Object.keys(sandbox), []);
});

/* ---- address fields ---- */
test("address: add with emoji and parts; empty parts are not stored", function(){
  var d = DATA.empty(), id = S.addAddress(d, "Тестова адреса", {emoji:" 🏡 ", street:"  Тестова   вулиця ", house:"1", flat:""});
  var a = d.addresses[0];
  eq(a.id, id);eq(a.emoji, "🏡");eq(a.street, "Тестова вулиця");eq(a.house, "1");ok(!("flat" in a));
  deq(DATA.validate(d), []);
});

test("address: edit changes only the given keys, empty removes, unknown fields stay", function(){
  var d = fixture(), a = d.addresses[0];
  a.note = "лишається";
  S.editAddress(d, a.id, {name:"Нова назва", emoji:"⭐", street:"Тестова", house:"2", flat:"3"});
  eq(a.name, "Нова назва");eq(a.emoji, "⭐");eq(a.flat, "3");
  S.editAddress(d, a.id, {emoji:"", flat:" "});
  ok(!("emoji" in a) && !("flat" in a));
  eq(a.street, "Тестова");eq(a.name, "Нова назва");eq(a.note, "лишається");
  deq(DATA.validate(d), []);
});

test("address: rules — name required, one emoji, length limits", function(){
  var d = fixture(), id = d.addresses[0].id;
  [{name:" "}, {emoji:"🏠🏡"}, {street:new Array(102).join("а")}, {house:new Array(22).join("1")}, {flat:new Array(22).join("1")}].forEach(function(f){
    assert.throws(function(){S.editAddress(d, id, f);}, function(e){return e.kind === "rule";}, JSON.stringify(f));
  });
  assert.throws(function(){S.addAddress(d, "Тест", {emoji:"ab"});}, function(e){return e.kind === "rule";});
  eq(d.addresses.length, 2);
});

test("address: copying services leaves the target's address fields alone", function(){
  var d = fixture();
  S.editAddress(d, "a1", {emoji:"🏠", street:"Перша"});
  var id = S.addAddress(d, "Третя адреса", {emoji:"🏡", street:"Друга"});
  S.copyServices(d, "a1", id, {from:"2026-12", starts:STARTS});
  var a = d.addresses[d.addresses.length - 1];
  eq(a.emoji, "🏡");eq(a.street, "Друга");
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
