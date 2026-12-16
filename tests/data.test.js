/* Tests for the DATA block of index.html: base64/UTF-8, GitHub Contents API load/save with a mocked fetch, the empty start
   (no data.json: nofile, create()), validate().
   Run: node tests/data.test.js
   All fixtures are synthetic: round numbers, fake ids, no real addresses, readings, accounts or tokens. */
"use strict";
var vm = require("vm");
var assert = require("assert");
var blocks = require("../tools/blocks");

var lib = blocks.load(), CALC = lib.CALC, DATA = lib.DATA;

/* ---- tiny async runner ---- */
var tests = [], passed = 0, failed = 0;
function test(name, fn){tests.push({name:name, fn:fn});}
var eq = assert.strictEqual, deq = assert.deepStrictEqual;
function ok(v, msg){assert.ok(v, msg);}
function clone(o){return JSON.parse(JSON.stringify(o));}
function has(list, re){ok(list.some(function(p){return re.test(p);}), "expected a problem matching " + re + ", got:\n" + list.join("\n"));}

/* ---- synthetic data ---- */
function fixture(){
  return {v:1, extra:{keep:"невідоме поле"}, addresses:[{
    id:"a1", name:"Тестова адреса", archived:false,
    services:[
      {id:"rent", name:"Оренда", type:"fixed", unit:"міс", acc:"TEST-000", from:"2024-01", tariffs:[{from:"2024-01", price:1000}]},
      {id:"el", name:"Світло", type:"meter", unit:"кВт·год", from:"2024-01",
        tariffs:[{from:"2024-01", price:{day:4, night:2}}, {from:"2024-06", price:{day:5, night:2.5}}],
        regs:[
          {id:"day", name:"День", from:"2024-01", starts:[{from:"2024-01", start:100}, {from:"2024-04", start:0, oldEnd:"150,5"}]},
          {id:"night", name:"Ніч", from:"2024-01", starts:[{from:"2024-01", start:50}]}
        ]},
      {id:"net", name:"Інтернет", type:"manual", from:"2024-01", to:"2024-06"}
    ],
    months:[
      {m:"2024-01", r:{el:{day:110, night:55}}, man:{net:200}, bill:{rent:1000, gas:"50,5"}},
      {m:"2024-02", r:{el:{day:"125,5", night:60}}, man:{net:200}}
    ]
  }]};
}

/* ---- fake GitHub Contents API ---- */
var fake = require("./fake-github"), server = fake.server, methods = fake.methods, b64wrap = fake.b64wrap;
function mkStore(srv){return DATA.store({owner:"test-owner", repo:"test-repo", token:"TEST-TOKEN", fetch:srv.fetch});}
function rejects(p){return p.then(function(){throw new Error("expected a rejection");}, function(e){return e;});}

console.log("data.test.js");

/* ---- base64 / UTF-8 ---- */
var UA = "Комуналка: ґанок, їжак, Є, ʼ, «лапки» — 12,5 ₴ 🏠\nТестова адреса №1";
test("base64: Ukrainian text round-trip, same bytes as Node's Buffer", function(){
  var b = DATA.encode(UA);
  eq(b, Buffer.from(UA, "utf8").toString("base64"));
  eq(DATA.decode(b), UA);
  eq(DATA.decode(b64wrap(b)), UA); // line breaks every 60 chars, as GitHub sends it
  var json = JSON.stringify({name:"Світло", unit:"кВт·год"}, null, 2);
  deq(JSON.parse(DATA.decode(DATA.encode(json))), {name:"Світло", unit:"кВт·год"});
});
test("base64: every padding length, empty string", function(){
  ["", "ї", "їж", "їжа", "a", "ab", "abc", "abcd", "€", "🏠x"].forEach(function(s){
    var b = DATA.encode(s);
    eq(b, Buffer.from(s, "utf8").toString("base64"), "encode " + JSON.stringify(s));
    eq(DATA.decode(b), s, "decode " + JSON.stringify(s));
  });
});
test("base64: invalid input and non-UTF-8 bytes throw", function(){
  assert.throws(function(){DATA.decode("@@@@");});
  assert.throws(function(){DATA.decode("A");});
  assert.throws(function(){DATA.decode(Buffer.from([0xD0, 0x28]).toString("base64"));}); // broken 2-byte sequence
});

/* ---- load ---- */
test("load: decodes UTF-8 JSON, keeps sha, sends the token", function(){
  var srv = server(fixture()), s = mkStore(srv);
  return s.load().then(function(d){
    eq(d.addresses[0].name, "Тестова адреса");
    eq(d.addresses[0].services[1].unit, "кВт·год");
    eq(s.sha(), "sha1");
    eq(srv.log[0].url, "https://api.github.com/repos/test-owner/test-repo/contents/data.json");
    eq(srv.log[0].auth, "Bearer TEST-TOKEN");
  });
});
test("load: readable errors for 401, 403, 404, network, broken JSON", function(){
  var cases = [[401, "auth", /токен/], [403, "forbidden", /доступу/], [404, "notfound", /test-owner\/test-repo/], [500, "http", /500/]];
  return Promise.all(cases.map(function(c){
    var srv = server(fixture());srv.status = c[0];
    return rejects(mkStore(srv).load()).then(function(e){eq(e.kind, c[1]);eq(e.status, c[0]);ok(c[2].test(e.message), e.message);});
  })).then(function(){
    return rejects(DATA.store({owner:"o", repo:"r", token:"t", fetch:function(){return Promise.reject(new TypeError("Failed to fetch"));}}).load());
  }).then(function(e){
    eq(e.kind, "network");ok(/зʼєднання/.test(e.message));
    var srv = server(fixture());srv.text = "{не json";
    return rejects(mkStore(srv).load());
  }).then(function(e){eq(e.kind, "format");});
});

/* ---- empty start: a repo without data.json ---- */
test("load: repo without data.json -> nofile (the token works); no repo or no access -> notfound", function(){
  var srv = server();
  return rejects(mkStore(srv).load()).then(function(e){
    eq(e.kind, "nofile");ok(/test-owner\/test-repo/.test(e.message), e.message);ok(/data\.json/.test(e.message), e.message);
    deq(srv.log.map(function(r){return r.method + " " + r.url.replace("https://api.github.com", "");}),
      ["GET /repos/test-owner/test-repo/contents/data.json", "GET /repos/test-owner/test-repo"]);
    srv.log.forEach(function(r){eq(r.auth, "Bearer TEST-TOKEN");ok(!/TEST-TOKEN/.test(r.url), "the token never goes into a URL");});
    var gone = server();gone.repo = false;
    return rejects(mkStore(gone).load());
  }).then(function(e){
    eq(e.kind, "notfound");ok(/не знайдено/.test(e.message) && /test-owner\/test-repo/.test(e.message), e.message);
    var empty = server();empty.emptyRepo = true; // a repo with no commits at all
    return rejects(mkStore(empty).load());
  }).then(function(e){eq(e.kind, "nofile");});
});
test("load: a 401 while checking the repo is still an auth error; a network error keeps the 404 meaning", function(){
  var srv = server(), real = srv.fetch;
  srv.fetch = function(u, o){return /contents/.test(u) ? real(u, o) : Promise.resolve({ok:false, status:401, headers:{get:function(){return null;}}, json:function(){return Promise.resolve({});}});};
  return rejects(DATA.store({owner:"test-owner", repo:"test-repo", token:"TEST-TOKEN", fetch:srv.fetch}).load()).then(function(e){
    eq(e.kind, "auth");
    srv.fetch = function(u, o){return /contents/.test(u) ? real(u, o) : Promise.reject(new TypeError("Failed to fetch"));};
    return rejects(DATA.store({owner:"test-owner", repo:"test-repo", token:"TEST-TOKEN", fetch:srv.fetch}).load());
  }).then(function(e){eq(e.kind, "notfound");});
});
test("create: PUT without sha, «Створено порожні дані», {v:1, addresses:[]}; then saves work", function(){
  function run(emptyRepo){
    var srv = server();srv.emptyRepo = emptyRepo;
    var s = mkStore(srv);
    return rejects(s.load()).then(function(e){
      eq(e.kind, "nofile");
      return s.create();
    }).then(function(d){
      deq(d, {v:1, addresses:[]});deq(s.data(), {v:1, addresses:[]});
      var put = srv.log[srv.log.length - 1];
      eq(put.method, "PUT");ok(/\/contents\/data\.json$/.test(put.url));
      eq(put.body.message, "Створено порожні дані");eq(put.body.message, DATA.EMPTY_MESSAGE);
      eq(put.body.sha, undefined);
      deq(JSON.parse(Buffer.from(put.body.content, "base64").toString("utf8")), {v:1, addresses:[]});
      deq(DATA.validate(srv.json()), []);
      eq(s.sha(), srv.sha);
      return s.save(function(x){x.addresses.push({id:"a1", name:"Тестова адреса", archived:false, services:[], months:[]});}, "Нова адреса «Тестова адреса»");
    }).then(function(){
      eq(srv.json().addresses[0].name, "Тестова адреса");
      eq(methods(srv), "GET GET PUT PUT");
    });
  }
  return run(false).then(function(){return run(true);});
});
test("create: data.json appeared meanwhile (another device) -> it is loaded, never overwritten", function(){
  var srv = server(), s = mkStore(srv), other = fixture();
  return rejects(s.load()).then(function(){
    srv.put(other); // created elsewhere after our load
    return s.create();
  }).then(function(d){
    deq(d, other);deq(s.data(), other);deq(srv.json(), other);
    eq(methods(srv), "GET GET PUT GET");
    eq(srv.log[2].body.sha, undefined);
  });
});
test("create: other errors are reported, nothing is written", function(){
  var srv = server(), s = mkStore(srv);
  return rejects(s.load()).then(function(){
    srv.status = 403;
    return rejects(s.create());
  }).then(function(e){eq(e.kind, "forbidden");eq(srv.text, null);eq(s.data(), null);});
});
test("empty(): a fresh object every time, valid schema", function(){
  var a = DATA.empty(), b = DATA.empty();
  ok(a !== b && a.addresses !== b.addresses);
  deq(a, {v:1, addresses:[]});deq(DATA.validate(a), []);
});

/* ---- save ---- */
test("save: PUT with sha, Ukrainian message, UTF-8 content; unknown fields survive", function(){
  var srv = server(fixture()), s = mkStore(srv);
  return s.load().then(function(){
    return s.save(function(d){d.addresses[0].months.push({m:"2024-03", r:{el:{day:130, night:65}}});}, "Показники за березень 2024");
  }).then(function(d){
    var put = srv.log[1];
    eq(put.method, "PUT");eq(put.body.sha, "sha1");eq(put.body.message, "Показники за березень 2024");
    var saved = srv.json();
    eq(saved.addresses[0].months.length, 3);
    eq(saved.addresses[0].services[1].unit, "кВт·год");
    deq(saved.extra, {keep:"невідоме поле"});
    eq(s.sha(), "sha2");
    deq(d, saved);
  });
});
test("save: the mutator gets a copy; a mutator that throws changes nothing", function(){
  var srv = server(fixture()), s = mkStore(srv), before;
  return s.load().then(function(d){
    before = clone(d);
    return rejects(s.save(function(x){x.addresses = null;throw new Error("boom");}, "x"));
  }).then(function(e){
    eq(e.message, "boom");deq(s.data(), before);eq(methods(srv), "GET");
    return rejects(s.save(function(x){x.addresses = "bad";}, "x"));
  }).then(function(e){eq(e.kind, "format");eq(methods(srv), "GET");});
});
test("conflict: re-reads, re-applies the same change to fresh data, keeps the other change", function(){
  var srv = server(fixture()), s = mkStore(srv), calls = 0;
  return s.load().then(function(){
    srv.edit(function(d){d.addresses[0].months[1].man.net = 250;}); // changed on another device after our load
    return s.save(function(d){calls++;d.addresses[0].months.push({m:"2024-03", man:{net:300}});}, "Березень");
  }).then(function(d){
    eq(methods(srv), "GET PUT GET PUT");
    eq(srv.log[1].body.sha, "sha1");eq(srv.log[3].body.sha, "sha2"); // retried with the fresh sha
    eq(calls, 2);
    var saved = srv.json();
    eq(saved.addresses[0].months[1].man.net, 250); // the other change is kept
    eq(saved.addresses[0].months[2].m, "2024-03"); // ours is applied
    deq(d, saved);eq(s.sha(), "sha3");
  });
});
test("conflict: 422 about sha is treated as a conflict too", function(){
  var srv = server(fixture()), s = mkStore(srv), first = true, realFetch = srv.fetch;
  srv.fetch = function(url, opts){
    if(opts.method === "PUT" && first){first = false;srv.log.push({method:"PUT"});
      return Promise.resolve({ok:false, status:422, headers:{get:function(){return null;}}, json:function(){return Promise.resolve({message:"Invalid request.\n\n\"sha\" wasn't supplied."});}});}
    return realFetch(url, opts);
  };
  s = mkStore(srv);
  return s.load().then(function(){return s.save(function(d){d.v = 1;}, "x");}).then(function(){eq(methods(srv), "GET PUT GET PUT");});
});
test("conflict twice: no blind overwrite, error, data reloaded", function(){
  var srv = server(fixture()), s = mkStore(srv), calls = 0;
  srv.beforePut = function(){srv.edit(function(d){d.addresses[0].name = "Змінено " + srv.n;});}; // someone wins every race
  return s.load().then(function(){
    return rejects(s.save(function(d){calls++;d.addresses[0].months = [];}, "x"));
  }).then(function(e){
    eq(e.kind, "conflict");eq(e.reloaded, true);ok(/перезавантажено/.test(e.message));
    eq(methods(srv), "GET PUT GET PUT GET"); // exactly one retry, then reload
    eq(calls, 2);
    eq(srv.json().addresses[0].months.length, 2); // our change never landed
    deq(s.data(), srv.json());eq(s.sha(), srv.sha); // local state = what is on GitHub now
  });
});
test("non-conflict error on save: no retry, local data unchanged", function(){
  var srv = server(fixture()), s = mkStore(srv), before;
  return s.load().then(function(d){
    before = clone(d);srv.status = 401;
    return rejects(s.save(function(x){x.addresses[0].name = "Нове";}, "x"));
  }).then(function(e){eq(e.kind, "auth");eq(methods(srv), "GET PUT");deq(s.data(), before);eq(s.sha(), "sha1");});
});
test("saves run one after another (no self-conflict)", function(){
  var srv = server(fixture()), s = mkStore(srv);
  return s.load().then(function(){
    return Promise.all([
      s.save(function(d){d.addresses[0].months.push({m:"2024-03"});}, "1"),
      s.save(function(d){d.addresses[0].months.push({m:"2024-04"});}, "2")
    ]);
  }).then(function(){
    eq(methods(srv), "GET PUT PUT");
    deq(srv.json().addresses[0].months.map(function(m){return m.m;}), ["2024-01", "2024-02", "2024-03", "2024-04"]);
  });
});

/* ---- validate ---- */
test("validate: good data has no problems", function(){
  deq(DATA.validate(fixture()), []);
  deq(DATA.validate({v:1, addresses:[]}), []);
});
test("validate: top level", function(){
  deq(DATA.validate(null), ["Дані мають бути обʼєктом JSON."]);
  deq(DATA.validate([]), ["Дані мають бути обʼєктом JSON."]);
  has(DATA.validate({v:2, addresses:[]}), /версія схеми «2»/);
  has(DATA.validate({v:1}), /немає списку адрес/);
});
test("validate: ids", function(){
  var d = fixture();delete d.addresses[0].id;
  has(DATA.validate(d), /Тестова адреса.*немає id адреси/);
  d = fixture();d.addresses.push(clone(d.addresses[0]));
  has(DATA.validate(d), /id «a1» повторюється/);
  d = fixture();d.addresses[0].services[1].regs[1].id = "day";
  has(DATA.validate(d), /«Світло» › лічильник «Ніч»: id «day» повторюється/);
  d = fixture();d.addresses[0].services[0].id = "";
  has(DATA.validate(d), /немає id послуги/);
});
test("validate: months in YYYY-MM", function(){
  var d = fixture();d.addresses[0].months[0].m = "2024-13";
  has(DATA.validate(d), /m «2024-13» не у форматі РРРР-ММ/);
  d = fixture();d.addresses[0].services[0].from = "2024-1";
  has(DATA.validate(d), /Оренда.*from «2024-1» не у форматі/);
  d = fixture();d.addresses[0].services[2].to = "2023-12";
  has(DATA.validate(d), /Інтернет.*to \(2023-12\) має бути пізніше за from/);
  d = fixture();d.addresses[0].months[1].m = "2024-01";
  has(DATA.validate(d), /місяць 2024-01: місяць повторюється/);
});
test("validate: unknown service type, missing tariffs", function(){
  var d = fixture();d.addresses[0].services[0].type = "gas";
  has(DATA.validate(d), /невідомий тип послуги «gas»/);
  d = fixture();d.addresses[0].services[0].tariffs = [];
  has(DATA.validate(d), /«Оренда»: немає жодного тарифу/);
  d = fixture();delete d.addresses[0].services[0].tariffs;
  has(DATA.validate(d), /«Оренда»: tariffs відсутній/);
  d = fixture();d.addresses[0].services[0].tariffs[0].from = "2024-03";
  has(DATA.validate(d), /перший тариф діє з 2024-03, а послуга — з 2024-01/);
});
test("validate: optional is a boolean, for a manual service only", function(){
  var d = fixture();d.addresses[0].services[2].optional = true;
  deq(DATA.validate(d), []);
  d.addresses[0].services[2].optional = false;
  deq(DATA.validate(d), []);
  d.addresses[0].services[2].optional = "так";
  has(DATA.validate(d), /«Інтернет»: optional має бути true або false/);
  d = fixture();d.addresses[0].services[0].optional = true;
  has(DATA.validate(d), /«Оренда»: optional можливий лише для послуги manual/);
  d.addresses[0].services[0].optional = false;
  deq(DATA.validate(d), []);
});
test("validate: tariffs must be sorted, prices must be numbers", function(){
  var d = fixture();d.addresses[0].services[1].tariffs.reverse();
  has(DATA.validate(d), /тарифи не впорядковані за датою \(2024-06 стоїть перед 2024-01\)/);
  d = fixture();d.addresses[0].services[1].tariffs[1].from = "2024-01";
  has(DATA.validate(d), /два записи з однаковим from 2024-01/);
  d = fixture();d.addresses[0].services[0].tariffs[0].price = "дорого";
  has(DATA.validate(d), /ціна «дорого» — не число/);
  d = fixture();d.addresses[0].services[0].tariffs[0].price = {x:1};
  has(DATA.validate(d), /лише в послузі meter/);
});
test("validate: per-register prices cover every active register, no unknown ones", function(){
  var d = fixture();delete d.addresses[0].services[1].tariffs[1].price.night;
  has(DATA.validate(d), /тариф з 2024-06: немає ціни для лічильника «Ніч»/);
  d = fixture();d.addresses[0].services[1].tariffs[0].price.peak = 9;
  has(DATA.validate(d), /ціна для невідомого лічильника «peak»/);
  // a register that ended before the tariff does not need a price in it
  d = fixture();d.addresses[0].services[1].regs[1].to = "2024-06";delete d.addresses[0].services[1].tariffs[1].price.night;
  deq(DATA.validate(d), []);
});
test("validate: address area and area services", function(){
  var d = fixture();d.addresses[0].area = 62.5;
  d.addresses[0].services.push({id:"kv", name:"Квартплата", type:"area", from:"2024-01", tariffs:[{from:"2024-01", price:"12,34"}]});
  deq(DATA.validate(d), []);
  d.addresses[0].area = "48,5";deq(DATA.validate(d), []);
  d.addresses[0].area = "багато";has(DATA.validate(d), /площа \(area\) «багато» — не число/);
  d.addresses[0].area = 0;has(DATA.validate(d), /площа \(area\) має бути більшою за 0/);
  d.addresses[0].area = -1;has(DATA.validate(d), /більшою за 0/);
  delete d.addresses[0].area;deq(DATA.validate(d), []); // an area service without the area: a month error, not a data problem
  d.addresses[0].services[3].tariffs[0].price = {x:1};has(DATA.validate(d), /«Квартплата» › тариф з 2024-01: окремі ціни для лічильників можливі лише в послузі meter/);
  d = fixture();d.addresses[0].services[0].type = "площа";has(DATA.validate(d), /невідомий тип послуги «площа» \(fixed, meter, manual або area\)/);
  d = fixture();d.addresses[0].services.push({id:"kv", name:"Квартплата", type:"area", from:"2024-01"});has(DATA.validate(d), /«Квартплата»: tariffs відсутній/);
});
test("validate: registers and starts", function(){
  var d = fixture();d.addresses[0].services[1].regs = [];
  has(DATA.validate(d), /«Світло»: немає жодного лічильника/);
  d = fixture();d.addresses[0].services[1].regs[1].starts = [];
  has(DATA.validate(d), /«Ніч»: немає початкового показника/);
  d = fixture();d.addresses[0].services[1].regs[0].starts.reverse();
  has(DATA.validate(d), /записи starts не впорядковані/);
  d = fixture();d.addresses[0].services[1].regs[1].starts[0].from = "2024-02";
  has(DATA.validate(d), /перший запис starts \(2024-02\) пізніше за початок лічильника \(2024-01\)/);
  d = fixture();d.addresses[0].services[1].regs[0].starts[1].oldEnd = "x";
  has(DATA.validate(d), /oldEnd «x» — не число/);
});
test("validate: readings and amounts point to known services and registers", function(){
  var d = fixture();d.addresses[0].months[0].r.el.peak = 5;
  has(DATA.validate(d), /місяць 2024-01: показник для невідомого лічильника «peak» послуги «Світло»/);
  d = fixture();d.addresses[0].months[0].r.water = {cold:5};
  has(DATA.validate(d), /показники для невідомої послуги «water»/);
  d = fixture();d.addresses[0].months[0].r.rent = {x:1};
  has(DATA.validate(d), /показники для послуги «Оренда», яка не має лічильників/);
  d = fixture();d.addresses[0].months[0].r.el.day = "12a";
  has(DATA.validate(d), /«Світло» › «День»: показник «12a» — не число/);
  d = fixture();d.addresses[0].services[1].regs[1].to = "2024-02";
  has(DATA.validate(d), /місяць 2024-02: показник лічильника «Ніч» поза періодом його дії/);
  d = fixture();d.addresses[0].months[1].man.rent = 5;
  has(DATA.validate(d), /сума вручну для послуги «Оренда», яка не має типу manual/);
  d = fixture();d.addresses[0].months[0].bill.rent = "n/a";
  has(DATA.validate(d), /рахунок «rent» «n\/a» — не число/);
  d = fixture();d.addresses[0].months.push({m:"2024-07", man:{net:1}});
  d.addresses[0].months[2].r = {el:{day:200, night:100}};
  d.addresses[0].services[1].to = "2024-07";
  has(DATA.validate(d), /показники для послуги «Світло» поза періодом її дії/);
});
test("validate: problems are plain strings with a readable location", function(){
  var d = fixture();d.addresses[0].months[0].m = "bad";d.addresses[0].services[0].type = "x";
  var p = DATA.validate(d);
  eq(p.length, 2);
  p.forEach(function(s){eq(typeof s, "string");ok(/^Адреса «Тестова адреса» › /.test(s), s);});
});

/* ---- block hygiene ---- */
test("DATA block needs no DOM, window or global fetch", function(){
  var sandbox = {TextEncoder:TextEncoder, TextDecoder:TextDecoder};
  var api = vm.runInNewContext("(" + lib.src.DATA + ")", sandbox)(CALC);
  eq(api.decode(api.encode(UA)), UA);
  deq(Object.keys(sandbox).sort(), ["TextDecoder", "TextEncoder"]);
});

/* ---- address: formatting and validation ---- */
test("address: label is «emoji Назва», without emoji just the name, without name the id", function(){
  eq(DATA.label({id:"a1", name:"Тестова", emoji:"🏠"}), "🏠 Тестова");
  eq(DATA.label({id:"a1", name:"Тестова", emoji:""}), "Тестова");
  eq(DATA.label({id:"a1"}), "a1");
});

test("address: full address skips empty parts and does not double the prefixes", function(){
  var f = DATA.fullAddress;
  eq(f({street:"Тестова", house:"1", flat:"2"}), "вул. Тестова, буд. 1, кв. 2");
  eq(f({street:"Тестова", house:"", flat:"2"}), "вул. Тестова, кв. 2");
  eq(f({house:"10-А"}), "буд. 10-А");
  eq(f({street:"  ", house:"  "}), "");
  eq(f({name:"Тестова адреса"}), "");
  eq(f({street:"просп. Тестовий", house:"буд. 1", flat:"офіс 3"}), "просп. Тестовий, буд. 1, офіс 3");
  eq(f({street:"Тестова площа"}), "Тестова площа");
  eq(f({street:"вул.Тестова"}), "вул.Тестова");
  eq(f({street:"Вулична"}), "вул. Вулична");
  eq(f({street:"Бульварна"}), "вул. Бульварна");
});

test("address: graphemes — one emoji of any composition is one", function(){
  ["🏠", "🏘️", "⛰️", "❤️", "👨‍👩‍👧", "👵🏽", "🇺🇦", "1️⃣", "🏴󠁧󠁢󠁳󠁣󠁴󠁿", "А"].forEach(function(e){eq(DATA.graphemes(e), 1, e);});
  eq(DATA.graphemes("🏠🏡"), 2);
  eq(DATA.graphemes("🇺🇦🇺🇦"), 2);
  eq(DATA.graphemes("ab"), 2);
  eq(DATA.graphemes(""), 0);
});

test("validate: address emoji, street, house, flat are optional strings; emoji is one character", function(){
  function problems(extra){return DATA.validate({v:1, addresses:[Object.assign({id:"a1", name:"Тестова", services:[], months:[]}, extra)]});}
  deq(problems({}), []);
  deq(problems({emoji:"👨‍👩‍👧", street:"Тестова", house:"1", flat:""}), []);
  eq(problems({house:5}).length, 1);
  eq(problems({emoji:7, flat:null}).length, 2);
  eq(problems({emoji:"🏠🏡"}).length, 1);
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
