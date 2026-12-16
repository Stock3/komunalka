/* Tests for the /*CALC*\/ block of index.html. Run: node tests/calc.test.js
   All fixtures are synthetic: round numbers, fake ids, no real addresses, readings or accounts. */
"use strict";
var fs = require("fs");
var path = require("path");
var vm = require("vm");
var assert = require("assert");

/* ---- extract and evaluate the CALC block ---- */
var html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
var OPEN = "/*CALC*/", CLOSE = "/*END CALC*/";
function count(s, sub){return s.split(sub).length - 1;}
if(count(html, OPEN) !== 1 || count(html, CLOSE) !== 1){
  console.error("index.html must contain exactly one " + OPEN + " and one " + CLOSE);
  process.exit(1);
}
var src = html.slice(html.indexOf(OPEN) + OPEN.length, html.indexOf(CLOSE));
var CALC = new Function("return (" + src + ")();")();

/* ---- tiny runner ---- */
var passed = 0, failed = 0;
function test(name, fn){
  try{fn();passed++;console.log("  ok   " + name);}
  catch(e){failed++;console.log("  FAIL " + name + "\n       " + (e && e.message || e).split("\n").join("\n       "));}
}
var eq = assert.strictEqual, deq = assert.deepStrictEqual;
function clone(o){return JSON.parse(JSON.stringify(o));}
function svc(month, id){return month.services.filter(function(s){return s.id === id;})[0];}
function levels(month, level){return month.issues.filter(function(i){return i.level === level;});}
var S = CALC.STATUS;

/* ---- synthetic fixture: one address, 4 services ---- */
function fixtureA(){
  return {
    id:"a1", name:"Тестова адреса", archived:false,
    services:[
      {id:"rent", name:"Оренда", type:"fixed", unit:"міс", from:"2024-01", tariffs:[{from:"2024-01", price:1000}]},
      {id:"el", name:"Світло", type:"meter", unit:"кВт·год", acc:"TEST-000", from:"2024-01",
        tariffs:[{from:"2024-01", price:{day:4.32, night:2.16}}, {from:"2024-04", price:{day:5, night:2.5}}],
        regs:[
          {id:"day", name:"День", from:"2024-01", starts:[{from:"2024-01", start:1000}]},
          {id:"night", name:"Ніч", from:"2024-01", starts:[{from:"2024-01", start:500}]}
        ]},
      {id:"water", name:"Вода", type:"meter", unit:"м³", from:"2024-01", tariffs:[{from:"2024-01", price:30.5}],
        regs:[
          {id:"hot", name:"Гаряча", from:"2024-01", starts:[{from:"2024-01", start:10}]},
          {id:"cold", name:"Холодна", from:"2024-01", starts:[{from:"2024-01", start:20}]},
          {id:"cold2", name:"Холодна 2", from:"2024-03", starts:[{from:"2024-03", start:0}]}
        ]},
      {id:"net", name:"Інтернет", type:"manual", unit:"міс", from:"2024-01", to:"2024-04", tariffs:[]}
    ],
    months:[
      {m:"2024-01", r:{el:{day:1100, night:550}, water:{hot:12, cold:25}}, man:{net:200},
        bill:{rent:1000, el:545.5, water:212.5, net:200, gas:50}},
      {m:"2024-02", r:{el:{day:1210, night:610}, water:{hot:14, cold:31}}, man:{net:200}, bill:{rent:1000}},
      {m:"2024-03", r:{el:{day:1300, night:650}, water:{hot:16, cold:36, cold2:3}}, man:{net:"250,5"}},
      {m:"2024-04", r:{el:{day:1400, night:700}, water:{hot:18, cold:41, cold2:6}}, man:{net:999}},
      {m:"2024-05", r:{el:{day:1500}}}
    ]
  };
}
/* one meter service, one register, shared price; readings given as {month: reading} */
function meterAddr(price, readings, starts, extra){
  var months = Object.keys(readings).map(function(m){return {m:m, r:{x:{r1:readings[m]}}};});
  var reg = {id:"r1", name:"Лічильник", from:"2024-01", starts:starts || [{from:"2024-01", start:0}]};
  var s = {id:"x", name:"Тест", type:"meter", unit:"од", from:"2024-01", tariffs:[{from:"2024-01", price:price}], regs:[reg]};
  if(extra)extra(s);
  return {id:"t", name:"Т", services:[s], months:months};
}
function fixedAddr(prices){
  return {id:"f", name:"Ф", months:[], services:prices.map(function(p, i){
    return {id:"s" + i, name:"S" + i, type:"fixed", unit:"", from:"2024-01", tariffs:[{from:"2024-01", price:p}]};
  })};
}

console.log("calc.test.js");

/* ---- kopeck rounding ---- */
test("kopeck rounding: half up, once per line", function(){
  eq(CALC.calcMonth(fixedAddr([1.005]), "2024-01").total, 101);  // float: Math.round(1.005*100) = 100
  eq(CALC.calcMonth(fixedAddr([0.125]), "2024-01").total, 13);   // half up, not to even
  eq(CALC.calcMonth(fixedAddr([0.124]), "2024-01").total, 12);
  eq(CALC.calcMonth(fixedAddr([2.675]), "2024-01").total, 268);  // float: 2.675.toFixed(2) = "2.67"
  eq(CALC.kop("-0.005"), -1);
  eq(CALC.kop("12,345"), 1235);
});
test("each line rounded separately, total = sum of lines (no whole-hryvnia rounding)", function(){
  var a = meterAddr(0.333, {"2024-01":1}, null, function(s){
    s.regs.push({id:"r2", name:"Б", from:"2024-01", starts:[{from:"2024-01", start:0}]});
    s.regs.push({id:"r3", name:"В", from:"2024-01", starts:[{from:"2024-01", start:0}]});
  });
  a.months[0].r.x.r2 = 1;a.months[0].r.x.r3 = 1;
  var c = CALC.calcMonth(a, "2024-01");
  deq(svc(c, "x").lines.map(function(l){return l.amount;}), [33, 33, 33]);
  eq(c.total, 99); // not round(0.999 грн) = 100
});

/* ---- float traps ---- */
test("float traps: 0.1 + 0.2, 0.3 − 0.1", function(){
  var D = CALC.D;
  eq(D.cmp(D.add(D.dec(0.1), D.dec(0.2)), D.dec(0.3)), 0);
  eq(D.str(D.sub(D.dec(0.3), D.dec(0.1))), "0.2");
  var man = {id:"m", name:"М", services:[
    {id:"a", name:"A", type:"manual", from:"2024-01"}, {id:"b", name:"B", type:"manual", from:"2024-01"}],
    months:[{m:"2024-01", man:{a:0.1, b:0.2}}]};
  eq(CALC.calcMonth(man, "2024-01").total, 30);
  // (0.3 − 0.1) × 0.025 = 0.005 грн = 0.5 коп → 1 коп; in floats it is 0.0049999… → 0
  var a = meterAddr(0.025, {"2024-01":0.1, "2024-02":0.3});
  var l = svc(CALC.calcMonth(a, "2024-02"), "x").lines[0];
  eq(l.cons, "0.2");eq(l.amount, 1);
});
test("decimal readings and 4-digit price are exact", function(){
  var a = meterAddr(4.3224, {"2024-01":12345.678, "2024-02":"12400,123"});
  var l = svc(CALC.calcMonth(a, "2024-02"), "x").lines[0];
  eq(l.cons, "54.445");eq(l.amount, 23533); // 54.445 × 4.3224 = 235.333068
});

/* ---- full month, tariffs ---- */
test("full month: fixed + per-reg prices + multi-register water + manual", function(){
  var c = CALC.calcMonth(fixtureA(), "2024-01");
  eq(c.status, S.OK);
  eq(svc(c, "rent").amount, 100000);
  deq(svc(c, "el").lines.map(function(l){return [l.reg, l.cons, l.price, l.amount];}),
    [["day", "100", "4.32", 43200], ["night", "50", "2.16", 10800]]);
  deq(svc(c, "water").lines.map(function(l){return [l.reg, l.prev, l.cur, l.amount];}),
    [["hot", "10", "12", 6100], ["cold", "20", "25", 15250]]);
  eq(svc(c, "net").amount, 20000);
  eq(c.total, 195350);
});
test("multi-register water: register added mid-history starts from its `start`", function(){
  var c = CALC.calcMonth(fixtureA(), "2024-03");
  deq(svc(c, "water").lines.map(function(l){return [l.reg, l.prev, l.cur, l.amount];}),
    [["hot", "14", "16", 6100], ["cold", "31", "36", 15250], ["cold2", "0", "3", 9150]]);
  eq(svc(c, "net").amount, 25050); // "250,5"
  eq(c.total, 203070);
  eq(svc(CALC.calcMonth(fixtureA(), "2024-02"), "water").lines.length, 2); // cold2 not yet active
});
test("tariff change mid-history applies from its month only", function(){
  var a = fixtureA();
  var march = CALC.calcMonth(a, "2024-03"), april = CALC.calcMonth(a, "2024-04");
  deq(svc(march, "el").lines.map(function(l){return l.amount;}), [38880, 8640]); // 90×4.32, 40×2.16
  deq(svc(april, "el").lines.map(function(l){return l.amount;}), [50000, 12500]); // 100×5, 50×2.5
  // adding a newer tariff never changes earlier months
  var b = fixtureA();
  b.services[1].tariffs.push({from:"2024-03", price:{day:99, night:99}});
  eq(CALC.calcMonth(b, "2024-02").total, CALC.calcMonth(a, "2024-02").total);
  eq(CALC.tariffFor(b.services[1], "2024-03").price.day, 99);
  eq(CALC.tariffFor(b.services[1], "2024-04").price.day, 5);
  eq(CALC.tariffFor(b.services[1], "2023-12"), null);
});
test("missing tariff or per-reg price → error", function(){
  var a = meterAddr({r9:1}, {"2024-01":5});
  eq(CALC.calcMonth(a, "2024-01").status, S.ERROR);
  var b = meterAddr(1, {"2023-12":1, "2024-01":5}, [{from:"2023-12", start:0}], function(s){s.from = "2023-12";s.regs[0].from = "2023-12";});
  var c = CALC.calcMonth(b, "2023-12");
  eq(c.status, S.ERROR);eq(c.total, null);
});

/* ---- service / register periods ---- */
test("service disabled from a month (`to` is exclusive)", function(){
  var a = fixtureA();
  ok(svc(CALC.calcMonth(a, "2024-03"), "net"));
  var apr = CALC.calcMonth(a, "2024-04");
  eq(svc(apr, "net"), undefined); // man.net in April is ignored
  eq(apr.status, S.OK);
  eq(apr.total, 193000);
});
test("register removed (`to`) is not required", function(){
  var a = fixtureA();
  a.services[2].regs[2].to = "2024-04";
  delete a.months[3].r.water.cold2;
  var apr = CALC.calcMonth(a, "2024-04");
  eq(apr.status, S.OK);
  eq(svc(apr, "water").lines.length, 2);
});

/* ---- meter replacement ---- */
var REPL = [{from:"2024-01", start:100}, {from:"2024-03", start:0, oldEnd:180}];
var REPL_READ = {"2024-01":120, "2024-02":170, "2024-03":15, "2024-04":40};
test("meter replacement with oldEnd: extra line for the old meter", function(){
  var a = meterAddr(2, REPL_READ, clone(REPL));
  var s = svc(CALC.calcMonth(a, "2024-03"), "x");
  deq(s.lines.map(function(l){return [l.kind, l.prev, l.cur, l.cons, l.amount];}),
    [["meter", "0", "15", "15", 3000], ["old", "170", "180", "10", 2000]]);
  eq(s.amount, 5000);
  var apr = svc(CALC.calcMonth(a, "2024-04"), "x").lines;
  eq(apr.length, 1);eq(apr[0].prev, "15"); // continues from the new meter
  eq(svc(CALC.calcMonth(a, "2024-02"), "x").lines[0].prev, "120");
});
test("meter replacement without oldEnd: remainder not charged", function(){
  var st = clone(REPL);delete st[1].oldEnd;
  var s = svc(CALC.calcMonth(meterAddr(2, REPL_READ, st), "2024-03"), "x");
  eq(s.lines.length, 1);eq(s.amount, 3000);
});
test("meter replacement: oldEnd lower than old meter's last reading → error", function(){
  var st = clone(REPL);st[1].oldEnd = 160;
  eq(CALC.calcMonth(meterAddr(2, REPL_READ, st), "2024-03").status, S.ERROR);
});
test("gap month: previous = last month that has data", function(){
  var a = meterAddr(1, {"2024-01":10, "2024-03":25});
  eq(CALC.calcMonth(a, "2024-02").status, S.MISSING);
  var l = svc(CALC.calcMonth(a, "2024-03"), "x").lines[0];
  eq(l.prev, "10");eq(l.amount, 1500);
});

/* ---- incomplete / invalid ---- */
test("incomplete month: total null, status «не заповнено»", function(){
  var c = CALC.calcMonth(fixtureA(), "2024-05");
  eq(c.status, "не заповнено");
  eq(c.total, null);
  eq(svc(c, "el").amount, null);
  ok(levels(c, "missing").length >= 3); // night, hot, cold, cold2
  // missing manual amount
  var a = fixtureA();delete a.months[1].man;
  var feb = CALC.calcMonth(a, "2024-02");
  eq(feb.status, S.MISSING);eq(feb.total, null);
  // month not in data at all
  eq(CALC.calcMonth(fixtureA(), "2024-09").total, null);
});
test("optional manual service: no amount = not charged (0), the month stays complete", function(){
  var a = fixtureA();a.services[3].optional = true;delete a.months[1].man;
  var feb = CALC.calcMonth(a, "2024-02"), net = svc(feb, "net");
  eq(feb.status, S.OK);
  deq([net.status, net.amount, net.none, net.lines.length, net.issues.length], [S.OK, 0, true, 0, 0]);
  eq(feb.total, CALC.calcMonth(fixtureA(), "2024-02").total - 20000);
  /* an amount, 0 included, is charged as usual */
  var mar = svc(CALC.calcMonth(a, "2024-03"), "net");
  deq([mar.amount, mar.none], [25050, undefined]);
  a.months[1].man = {net:0};
  deq([svc(CALC.calcMonth(a, "2024-02"), "net").amount, svc(CALC.calcMonth(a, "2024-02"), "net").none], [0, undefined]);
  a.months[1].man = {net:"abc"};
  eq(CALC.calcMonth(a, "2024-02").status, S.ERROR, "invalid text is still an error");
  /* only optional === true counts */
  var b = fixtureA();b.services[3].optional = "так";delete b.months[1].man;
  eq(CALC.calcMonth(b, "2024-02").status, S.MISSING);
});
test("per-register consumption is known even when the month is incomplete; errors leave the register out", function(){
  var c = CALC.calcMonth(fixtureA(), "2024-05"), el = svc(c, "el");
  eq(c.status, S.MISSING);
  deq(el.regs, [{id:"day", name:"День", status:S.OK, cons:"100"}, {id:"night", name:"Ніч", status:S.MISSING, cons:null}]);
  var a = fixtureA();a.months[1].r.el.day = 1050;
  deq(svc(CALC.calcMonth(a, "2024-02"), "el").regs.map(function(r){return r.status + ":" + r.cons;}), [S.ERROR + ":null", S.OK + ":60"]);
  a = fixtureA();a.services[1].tariffs[0].price = {day:4.32};
  deq(svc(CALC.calcMonth(a, "2024-02"), "el").regs.map(function(r){return r.status + ":" + r.cons;}), [S.OK + ":110", S.ERROR + ":null"], "no price for «Ніч»");
  eq(svc(CALC.calcMonth(fixtureA(), "2024-02"), "rent").regs, undefined);
});
test("reading lower than previous → error, no negative sum", function(){
  var a = fixtureA();a.months[1].r.el.day = 1050;
  var c = CALC.calcMonth(a, "2024-02");
  eq(c.status, S.ERROR);eq(c.total, null);
  eq(levels(c, "error").length, 1);
  eq(levels(c, "error")[0].reg, "day");
  eq(svc(c, "el").amount, null);
  eq(CALC.calcMonth(meterAddr(1, {"2024-01":"abc"}), "2024-01").status, S.ERROR);
});
test("first reading with no `starts` → error", function(){
  eq(CALC.calcMonth(meterAddr(1, {"2024-01":5}, []), "2024-01").status, S.ERROR);
});

/* ---- 2× warning ---- */
test("consumption > 2× average of last 3 months → warning (total still computed)", function(){
  var base = {"2024-01":10, "2024-02":20, "2024-03":30, "2024-04":40};
  base["2024-05"] = 61; // 21 > 2×10
  var c = CALC.calcMonth(meterAddr(1, base), "2024-05");
  eq(c.status, S.OK);eq(c.total, 2100);
  eq(levels(c, "warning").length, 1);
  base["2024-05"] = 60; // exactly 2× → no warning
  eq(levels(CALC.calcMonth(meterAddr(1, base), "2024-05"), "warning").length, 0);
  // only the last 3 months count: early huge month is ignored
  var b = {"2024-01":1000, "2024-02":1010, "2024-03":1020, "2024-04":1030, "2024-05":1055};
  eq(levels(CALC.calcMonth(meterAddr(1, b), "2024-05"), "warning").length, 1);
  // no history → no warning
  eq(levels(CALC.calcMonth(meterAddr(1, {"2024-01":500}), "2024-01"), "warning").length, 0);
});

/* ---- reconciliation ---- */
test("reconciliation: per-service and total diff (bill − calc)", function(){
  var r = CALC.reconcile(fixtureA(), "2024-01");
  var by = {};r.rows.forEach(function(x){by[x.id] = x;});
  deq([by.rent.calc, by.rent.bill, by.rent.diff], [100000, 100000, 0]);
  deq([by.el.calc, by.el.bill, by.el.diff], [54000, 54550, 550]);
  deq([by.water.calc, by.water.bill, by.water.diff], [21350, 21250, -100]);
  deq([by.net.diff], [0]);
  deq([by.gas.calc, by.gas.bill, by.gas.diff], [0, 5000, 5000]); // billed, not a service
  eq(r.calcTotal, 195350);eq(r.billTotal, 200800);
  eq(r.diff, 5450);eq(r.diff, r.billTotal - r.calcTotal);
  eq(r.complete, true);
});
test("reconciliation: missing bills → incomplete", function(){
  var r = CALC.reconcile(fixtureA(), "2024-02");
  eq(r.complete, false);eq(r.diff, 0);eq(r.billTotal, 100000);
  var by = {};r.rows.forEach(function(x){by[x.id] = x;});
  eq(by.el.bill, null);eq(by.el.diff, null);
});

/* ---- year summary ---- */
test("year summary: month totals, year total, consumption per register", function(){
  var y = CALC.yearSummary(fixtureA(), 2024);
  eq(y.months.length, 12);
  deq(y.months.slice(0, 5).map(function(m){return [m.m, m.total];}),
    [["2024-01", 195350], ["2024-02", 204880], ["2024-03", 203070], ["2024-04", 193000], ["2024-05", null]]);
  eq(y.months[4].status, S.MISSING);
  eq(y.total, 796300);eq(y.filled, 4);eq(y.complete, false);
  var day = y.consumption.filter(function(e){return e.reg === "day";})[0];
  eq(day.total, "500"); // 100+110+90+100+100
  eq(day.months["2024-05"], "100");
  var c2 = y.consumption.filter(function(e){return e.reg === "cold2";})[0];
  eq(c2.months["2024-01"], undefined);eq(c2.total, "6");
  eq(CALC.yearSummary(fixtureA(), 2023).months.length, 0);
});
test("year summary counts the old meter remainder in consumption", function(){
  var y = CALC.yearSummary(meterAddr(2, REPL_READ, clone(REPL)), 2024);
  eq(y.consumption[0].months["2024-03"], "25"); // 15 new + 10 old
  eq(y.total, (20 + 50 + 25 + 25) * 200);
});

/* ---- month list ---- */
test("monthsOf: first to last month with data, gaps included, inactive months skipped", function(){
  deq(CALC.monthsOf(fixtureA()), ["2024-01", "2024-02", "2024-03", "2024-04", "2024-05"]);
  deq(CALC.monthsOf(meterAddr(1, {"2024-11":1, "2025-02":2})), ["2024-11", "2024-12", "2025-01", "2025-02"]);
  var a = meterAddr(1, {"2024-01":1, "2024-04":2});a.services[0].to = "2024-02";
  a.services.push({id:"y", type:"fixed", from:"2024-04", tariffs:[{from:"2024-04", price:1}]});
  deq(CALC.monthsOf(a), ["2024-01", "2024-04"]);
  deq(CALC.monthsOf({services:[], months:[]}), []);
  eq(CALC.nextMonth("2024-12"), "2025-01");
});

/* ---- misc ---- */
test("money formatting", function(){
  eq(CALC.money(123456), "1 234,56");
  eq(CALC.money(-5), "−0,05");
  eq(CALC.money(null), "—");
});
/* ---- area services: price per m² × the address's area ---- */
function areaAddr(area, price){
  var a = {id:"a9", name:"Тестова адреса", services:[
    {id:"rent", name:"Квартплата", type:"area", from:"2024-01", tariffs:[{from:"2024-01", price:price}, {from:"2024-03", price:20}]},
    {id:"tv", name:"Телебачення", type:"fixed", from:"2024-01", tariffs:[{from:"2024-01", price:100}]}
  ], months:[]};
  if(area !== undefined)a.area = area;
  return a;
}
test("area: amount = price per m² × area, one line, in the month's total", function(){
  var c = CALC.calcMonth(areaAddr(62.5, 12.34), "2024-01"), r = svc(c, "rent");
  eq(r.status, S.OK);eq(r.amount, 77125);eq(r.area, "62.5");
  deq(r.lines, [{kind:"area", reg:null, regName:null, prev:null, cur:null, cons:"62.5", price:"12.34", amount:77125}]);
  eq(c.status, S.OK);eq(c.total, 77125 + 10000);
  /* a later tariff applies from its month on; earlier months keep theirs */
  eq(svc(CALC.calcMonth(areaAddr(62.5, 12.34), "2024-02"), "rent").amount, 77125);
  eq(svc(CALC.calcMonth(areaAddr(62.5, 12.34), "2024-03"), "rent").amount, 125000);
});
test("area: exact arithmetic, rounded once to the kopeck, half up", function(){
  eq(svc(CALC.calcMonth(areaAddr("33,3", 1.25), "2024-01"), "rent").amount, 4163);   // 41.625 -> 41.63
  eq(svc(CALC.calcMonth(areaAddr(33.3, "1.2"), "2024-01"), "rent").amount, 3996);    // 39.96 exactly (no float error)
  eq(svc(CALC.calcMonth(areaAddr("45.55", 2.11), "2024-01"), "rent").amount, 9611);  // 96.1105 -> 96.11
  eq(svc(CALC.calcMonth(areaAddr(0.1, 0.3), "2024-01"), "rent").amount, 3);          // 0.03
  eq(svc(CALC.calcMonth(areaAddr(10.005, 1), "2024-01"), "rent").amount, 1001);      // 10.005 -> 10.01
});
test("area: no area, an invalid or non-positive one -> error with code noarea; no partial total", function(){
  [undefined, "", "abc", 0, -5].forEach(function(v){
    var c = CALC.calcMonth(areaAddr(v, 10), "2024-01"), r = svc(c, "rent");
    eq(r.status, S.ERROR, String(v));eq(r.amount, null);eq(c.total, null);eq(c.status, S.ERROR);
    eq(r.issues[0].code, "noarea");
    ok(/площ/.test(r.issues[0].msg));
  });
});
test("area: no tariff for the month -> error with code notariff; per-meter prices are not a tariff here", function(){
  var a = areaAddr(50, 10);
  a.services[0].tariffs[0].from = "2024-02";
  var r = svc(CALC.calcMonth(a, "2024-01"), "rent");
  eq(r.status, S.ERROR);eq(r.issues[0].code, "notariff");
  var b = areaAddr(50, {x:1});
  eq(svc(CALC.calcMonth(b, "2024-01"), "rent").issues[0].msg, "некоректний тариф");
});
test("issue codes: a meter without a previous reading (noprev) or with a broken start (start)", function(){
  var a = {id:"a", services:[{id:"w", name:"Вода", type:"meter", from:"2024-01", tariffs:[{from:"2024-01", price:10}],
    regs:[{id:"c", name:"Холодна", from:"2024-01", starts:[{from:"2024-02", start:0}]}]}], months:[{m:"2024-01", r:{w:{c:5}}}]};
  eq(CALC.calcMonth(a, "2024-01").issues[0].code, "noprev");
  a.services[0].regs[0].starts[0] = {from:"2024-01", start:"x"};
  eq(CALC.calcMonth(a, "2024-01").issues[0].code, "start");
  eq(CALC.prevMonth("2024-01"), "2023-12");eq(CALC.prevMonth("2024-10"), "2024-09");
});

test("CALC block is self-contained (no DOM, no globals)", function(){
  var sandbox = {};
  var api = vm.runInNewContext("(" + src + ")()", sandbox);
  deq(Object.keys(sandbox), []);
  eq(typeof api.calcMonth, "function");
});

function ok(v){assert.ok(v);}

console.log("\n" + passed + " passed, " + failed + " failed");
process.exit(failed ? 1 : 0);
