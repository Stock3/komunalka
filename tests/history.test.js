/* Tests for the /*HISTORY*\/ block of index.html. Run: node tests/history.test.js
   All fixtures are synthetic: round numbers, fake ids, no real addresses, readings or accounts. */
"use strict";
var assert = require("assert");
var blocks = require("../tools/blocks");

var lib = blocks.load(), CALC = lib.CALC, HISTORY = lib.HISTORY;

/* ---- tiny runner ---- */
var passed = 0, failed = 0;
function test(name, fn){
  try{fn();passed++;console.log("  ok   " + name);}
  catch(e){failed++;console.log("  FAIL " + name + "\n       " + (e && e.message || e).split("\n").join("\n       "));}
}
var eq = assert.strictEqual, deq = assert.deepStrictEqual;
function byId(list, id){return list.filter(function(x){return x.id === id;})[0];}
function year(h, y){return h.years.filter(function(Y){return Y.year === y;})[0];}
function mon(h, m){return h.months.filter(function(mo){return mo.m === m;})[0];}
var S = CALC.STATUS;

/* ---- synthetic fixture: fixed, meter with two registers (own prices, a tariff change), meter with a replacement (oldEnd), manual.
   Crosses a year boundary; 2026-02 is incomplete (no manual amount), 2026-03 has an error (reading below the previous one). */
function fixture(){
  return {
    id:"a1", name:"Тестова адреса", archived:false,
    services:[
      {id:"rent", name:"Оренда", type:"fixed", unit:"міс", from:"2025-11", tariffs:[{from:"2025-11", price:1000}]},
      {id:"el", name:"Світло", type:"meter", unit:"кВт·год", acc:"TEST-000", from:"2025-11",
        tariffs:[{from:"2025-11", price:{day:4, night:2}}, {from:"2026-01", price:{day:5, night:2.5}}],
        regs:[
          {id:"day", name:"День", from:"2025-11", starts:[{from:"2025-11", start:1000}]},
          {id:"night", name:"Ніч", from:"2025-11", starts:[{from:"2025-11", start:500}]}
        ]},
      {id:"water", name:"Вода", type:"meter", unit:"м³", from:"2025-11", tariffs:[{from:"2025-11", price:30}],
        regs:[
          {id:"hot", name:"Туалет", from:"2025-11", starts:[{from:"2025-11", start:10}]},
          {id:"cold", name:"Ванна", from:"2025-11", starts:[{from:"2025-11", start:20}, {from:"2026-01", start:0, oldEnd:35}]}
        ]},
      {id:"net", name:"Інтернет", type:"manual", unit:"міс", from:"2025-11", tariffs:[]}
    ],
    months:[
      {m:"2025-11", r:{el:{day:1100, night:550}, water:{hot:12, cold:25}}, man:{net:200}, bill:{rent:1000}},
      {m:"2025-12", r:{el:{day:1200, night:600}, water:{hot:14, cold:31}}, man:{net:200}},
      {m:"2026-01", r:{el:{day:1300, night:640}, water:{hot:15, cold:3}}, man:{net:"250,5"}},
      {m:"2026-02", r:{el:{day:1400, night:680}, water:{hot:16, cold:5}}},
      {m:"2026-03", r:{el:{day:1350, night:700}, water:{hot:17, cold:7}}, man:{net:200}},
      {m:"2026-04", r:{el:{day:1500, night:720}, water:{hot:18, cold:9}}, man:{net:200}}
    ]
  };
}
/* one meter service, one register; readings {month: reading} */
function meterAddr(readings, starts){
  return {id:"t", name:"Т", services:[{id:"x", name:"Тест", type:"meter", unit:"од", from:"2024-01", tariffs:[{from:"2024-01", price:10}],
    regs:[{id:"r1", name:"Лічильник", from:"2024-01", starts:starts}]}],
    months:Object.keys(readings).map(function(m){return {m:m, r:{x:{r1:readings[m]}}};})};
}

console.log("history.test.js");

test("the HISTORY block has no DOM or globals", function(){
  ["document", "window", "localStorage", "fetch("].forEach(function(w){assert.ok(lib.src.HISTORY.indexOf(w) < 0, w);});
});

test("every month total equals CALC.calcMonth; services add up to it", function(){
  var a = fixture(), h = HISTORY.build(a);
  deq(h.months.map(function(mo){return mo.m;}), CALC.monthsOf(a));
  h.months.forEach(function(mo){
    var c = CALC.calcMonth(a, mo.m);
    eq(mo.total, c.total, mo.m);
    eq(mo.status, c.status, mo.m);
    mo.services.forEach(function(s){eq(s.amount, byId(c.services, s.id).amount, mo.m + " " + s.id);});
    if(mo.total !== null)eq(mo.services.reduce(function(x, s){return x + s.amount;}, 0), mo.total, mo.m);
  });
  eq(mon(h, "2025-11").total, 191000);
  eq(mon(h, "2026-01").total, 209050);
});

test("per-register consumption and the service total", function(){
  var mo = mon(HISTORY.build(fixture()), "2025-12"), el = byId(mo.services, "el");
  eq(el.cons, "150");
  deq(el.regs, [{id:"day", name:"День", cons:"100"}, {id:"night", name:"Ніч", cons:"50"}]);
  eq(el.amount, 50000);
  var rent = byId(mo.services, "rent"), net = byId(mo.services, "net");
  eq(rent.cons, null);eq(rent.regs, null);eq(rent.amount, 100000);
  eq(net.cons, null);eq(net.amount, 20000);
});

test("meter replacement with oldEnd: the old meter's remainder is counted in the register", function(){
  var w = byId(mon(HISTORY.build(fixture()), "2026-01").services, "water");
  /* new meter 0 → 3, old meter 31 → 35 */
  deq(w.regs, [{id:"hot", name:"Туалет", cons:"1"}, {id:"cold", name:"Ванна", cons:"7"}]);
  eq(w.cons, "8");
  eq(w.amount, 24000);
  var c = CALC.calcMonth(fixture(), "2026-01"), cw = byId(c.services, "water");
  eq(cw.lines.filter(function(l){return l.kind === "old";}).length, 1);
});

test("meter replacement without oldEnd: only the new meter", function(){
  var starts = [{from:"2024-01", start:0}, {from:"2024-03", start:0}];
  var h = HISTORY.build(meterAddr({"2024-01":10, "2024-02":20, "2024-03":5}, starts));
  eq(byId(mon(h, "2024-03").services, "x").cons, "5");
  eq(mon(h, "2024-03").total, 5000);
  starts[1].oldEnd = 25;
  h = HISTORY.build(meterAddr({"2024-01":10, "2024-02":20, "2024-03":5}, starts));
  eq(byId(mon(h, "2024-03").services, "x").cons, "10");
  eq(mon(h, "2024-03").total, 10000);
  eq(year(h, "2024").total, 10000 + 10000 + 10000);
});

test("incomplete and error months keep their status and are left out of sums", function(){
  var h = HISTORY.build(fixture()), y = year(h, "2026");
  eq(mon(h, "2026-02").status, S.MISSING);eq(mon(h, "2026-02").total, null);
  eq(mon(h, "2026-03").status, S.ERROR);eq(mon(h, "2026-03").total, null);
  eq(byId(mon(h, "2026-02").services, "el").cons, "140", "a complete service still shows its own consumption");
  eq(byId(mon(h, "2026-03").services, "el").cons, null);
  eq(y.count, 4);eq(y.filled, 2);eq(y.complete, false);
  eq(y.total, 209050 + 209000);
  eq(y.services.reduce(function(x, s){return x + s.amount;}, 0), y.total);
  var el = byId(y.services, "el");
  eq(el.months, 2);
  /* Jan 100 + Apr 150 (from the error month's reading); Feb (incomplete month) is not counted */
  deq(el.regs, [{id:"day", name:"День", cons:"250"}, {id:"night", name:"Ніч", cons:"60"}]);
  eq(el.cons, "310");
  var ys = CALC.yearSummary(fixture(), "2026");
  eq(byId(ys.consumption.map(function(e){e.id = e.reg;return e;}), "day").total, "350", "CALC's year summary counts the incomplete month");
});

test("year boundaries: December and January go to their own years", function(){
  var a = fixture(), h = HISTORY.build(a);
  deq(h.years.map(function(Y){return Y.year;}), ["2025", "2026"]);
  var y25 = year(h, "2025");
  deq(y25.months.map(function(mo){return mo.m;}), ["2025-11", "2025-12"]);
  eq(y25.total, 191000 + 194000);eq(y25.filled, 2);eq(y25.count, 2);eq(y25.complete, true);
  /* January's consumption is counted from December's reading, but belongs to 2026 */
  eq(byId(year(h, "2026").services, "water").cons, "11");
  eq(byId(y25.services, "water").cons, "15");
  deq(byId(y25.services, "water").regs, [{id:"hot", name:"Туалет", cons:"4"}, {id:"cold", name:"Ванна", cons:"11"}]);
});

test("year totals and consumption match CALC.yearSummary when every month is complete", function(){
  var a = fixture(), h = HISTORY.build(a);
  h.years.forEach(function(Y){eq(Y.total, CALC.yearSummary(a, Y.year).total, Y.year);});
  var ys = CALC.yearSummary(a, "2025"), y = year(h, "2025");
  ys.consumption.forEach(function(e){
    var s = byId(y.services, e.service);
    eq(byId(s.regs, e.reg).cons, e.total, e.service + "/" + e.reg);
  });
  eq(y.services.map(function(s){return s.id;}).join(), "rent,el,water,net", "settings order");
});

test("exact decimals in consumption, no float drift", function(){
  var h = HISTORY.build(meterAddr({"2024-01":0.1, "2024-02":0.3, "2024-03":"0,6"}, [{from:"2024-01", start:0}]));
  eq(byId(mon(h, "2024-02").services, "x").cons, "0.2");
  eq(byId(year(h, "2024").services, "x").cons, "0.6");
  eq(year(h, "2024").total, 100 + 200 + 300);
});

test("services(): stable colour slot by settings position, registers too", function(){
  var s = HISTORY.services(fixture());
  deq(s.map(function(x){return x.id + ":" + x.slot;}), ["rent:0", "el:1", "water:2", "net:3"]);
  deq(s[1].regs.map(function(r){return r.id + ":" + r.slot;}), ["day:0", "night:1"]);
  deq(s[0].regs, []);
});

test("meterServices() and consumption() for the chart", function(){
  var h = HISTORY.build(fixture());
  deq(HISTORY.meterServices(h).map(function(s){return s.id;}), ["el", "water"]);
  var c = HISTORY.consumption(h, "el");
  deq(c.map(function(x){return x.m;}), CALC.monthsOf(fixture()));
  deq(c[1], {m:"2025-12", status:S.OK, active:true, ok:true, full:true, cons:150, regs:{day:100, night:50}, lack:[]});
  /* 2026-02: the month is incomplete (no manual amount), but both electricity readings are known */
  deq(c[3], {m:"2026-02", status:S.OK, active:true, ok:true, full:true, cons:140, regs:{day:100, night:40}, lack:[]});
  /* 2026-03: «День» is below the previous reading (error) and is left out; «Ніч» is still shown */
  deq(c[4], {m:"2026-03", status:S.ERROR, active:true, ok:true, full:false, cons:20, regs:{night:20},
    lack:[{id:"day", name:"День", status:S.ERROR}]});
  var later = fixture();
  later.services[2].to = "2026-03";
  later.months[4].r.water = undefined;later.months[5].r.water = undefined;
  c = HISTORY.consumption(HISTORY.build(later), "water");
  eq(c[4].active, false);eq(c[5].active, false);
  var only = HISTORY.consumption(h, "water", h.months.slice(-2));
  deq(only.map(function(x){return x.m;}), ["2026-03", "2026-04"]);
});

test("consumption chart: a register shows as soon as both readings are known; money stays complete-only", function(){
  var a = fixture();
  a.months[5].r.el = {day:1500};                // 2026-04: «Ніч» not entered yet
  a.months.push({m:"2026-05", r:{water:{hot:19, cold:10}}}); // nothing for electricity, no manual amount
  var h = HISTORY.build(a), c = HISTORY.consumption(h, "el");
  var apr = c[5], may = c[6];
  eq(mon(h, "2026-04").total, null, "the month is incomplete");
  deq(apr, {m:"2026-04", status:S.MISSING, active:true, ok:true, full:false, cons:150, regs:{day:150},
    lack:[{id:"night", name:"Ніч", status:S.MISSING}]});
  deq([may.ok, may.cons, may.status], [false, null, S.MISSING], "no readings at all: no bar");
  var w = HISTORY.consumption(h, "water")[6];
  deq([w.ok, w.full, w.cons], [true, true, 2], "water is complete in an incomplete month");
  /* sums: only complete months, as before */
  var y = year(h, "2026");
  eq(y.filled, 1);eq(y.total, 209050);
  eq(byId(y.services, "el").cons, "140", "the year breakdown counts complete months only");
});

test("consumption chart: a register without a price is left out; no tariff at all still shows readings", function(){
  var a = fixture();
  a.services[1].tariffs[1].price = {day:5};     // from 2026-01 «Ніч» has no price → error for that register
  var c = HISTORY.consumption(HISTORY.build(a), "el")[2];
  deq([c.ok, c.full, c.status, c.regs], [true, false, S.ERROR, {day:100}]);
  var b = meterAddr({"2024-01":10, "2024-02":30}, [{from:"2024-01", start:0}]);
  b.services[0].tariffs = [{from:"2024-02", price:10}];
  var h = HISTORY.build(b);
  eq(mon(h, "2024-01").status, S.ERROR);
  deq(HISTORY.consumption(h, "x")[0].regs, {r1:10}, "the readings are fine, only the price is unknown");
  deq(HISTORY.meterServices(h).map(function(s){return s.id;}), ["x"]);
});

test("meterServices(): any month with known consumption counts; limited to the months shown", function(){
  var b = meterAddr({"2024-01":10}, [{from:"2024-01", start:0}]);
  b.services.push({id:"m", name:"Вручну", type:"manual", from:"2024-01"});
  var h = HISTORY.build(b);
  eq(mon(h, "2024-01").total, null);
  deq(HISTORY.meterServices(h).map(function(s){return s.id;}), ["x"], "incomplete month, consumption known");
  b.months.push({m:"2025-01", man:{m:10}});
  h = HISTORY.build(b);
  deq(HISTORY.meterServices(h, year(h, "2025").months), [], "no readings in that year");
});

test("optional manual service: not charged months are complete, amount 0, left out of the year's breakdown", function(){
  var a = fixture();
  a.services[3].optional = true;
  var h = HISTORY.build(a), feb = mon(h, "2026-02"), net = byId(feb.services, "net");
  eq(feb.status, S.OK);eq(feb.total, CALC.calcMonth(a, "2026-02").total);
  deq([net.none, net.amount, net.status], [true, 0, S.OK]);
  eq(byId(mon(h, "2026-01").services, "net").none, false);
  var y = year(h, "2026"), yn = byId(y.services, "net");
  eq(y.filled, 3);
  eq(yn.months, 2, "January and April only");eq(yn.amount, 25050 + 20000);
  eq(y.services.reduce(function(x, s){return x + s.amount;}, 0), y.total);
  a.months.forEach(function(mo){delete mo.man;});
  h = HISTORY.build(a);
  eq(byId(year(h, "2025").services, "net"), undefined, "never charged: not in the breakdown");
});

test("area service: its m² in the month and in the year (when the same all year)", function(){
  var a = {id:"a", name:"Тестова адреса", area:50, services:[{id:"kv", name:"Квартплата", type:"area", from:"2024-01", tariffs:[{from:"2024-01", price:10}]}],
    months:[{m:"2024-01", bill:{kv:1}}, {m:"2024-02", bill:{kv:1}}]};
  var h = HISTORY.build(a), s = byId(mon(h, "2024-01").services, "kv");
  eq(s.area, "50");eq(s.amount, 50000);eq(s.cons, null);
  var y = byId(year(h, "2024").services, "kv");
  eq(y.area, "50");eq(y.amount, 100000);eq(y.months, 2);eq(year(h, "2024").total, 100000);
  a.area = "abc";
  h = HISTORY.build(a);
  eq(byId(mon(h, "2024-01").services, "kv").area, null);eq(year(h, "2024").filled, 0);
  deq(HISTORY.meterServices(h), []); // not a consumption chart
});
test("no data: empty history", function(){
  var a = fixture();a.months = [];
  deq(HISTORY.build(a).months, []);deq(HISTORY.build(a).years, []);
  deq(HISTORY.meterServices(HISTORY.build(a)), []);
  deq(HISTORY.build({id:"x"}).years, []);
});

test("axis ticks", function(){
  deq(HISTORY.ticks(1234), [0, 500, 1000, 1500]);
  deq(HISTORY.ticks(1000), [0, 250, 500, 750, 1000]);
  deq(HISTORY.ticks(45.5), [0, 20, 40, 60]);
  deq(HISTORY.ticks(0.3), [0, 0.1, 0.2, 0.3]);
  deq(HISTORY.ticks(0), [0, 1]);
  deq(HISTORY.ticks(7, 3), [0, 2.5, 5, 7.5]);
});

console.log("\n" + passed + " passed, " + failed + " failed");
process.exit(failed ? 1 : 0);
