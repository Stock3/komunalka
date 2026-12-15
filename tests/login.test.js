/* Tests for the LOGIN block of index.html: the login link #login?owner=…&repo=… and the «Сховище даних» field (owner/repo).
   A token is never accepted from a link or from the owner/repo field, and never comes back out of any function.
   Run: node tests/login.test.js
   All fixtures are synthetic: made-up logins and repo names, fake token-shaped strings that were never real tokens. */
"use strict";
var vm = require("vm");
var assert = require("assert");
var blocks = require("../tools/blocks");

var lib = blocks.load(), L = lib.LOGIN;

/* ---- tiny runner ---- */
var tests = [], passed = 0, failed = 0;
function test(name, fn){tests.push({name:name, fn:fn});}
var eq = assert.strictEqual, deq = assert.deepStrictEqual;
function ok(v, msg){assert.ok(v, msg);}
function throwsRe(fn, re){
  try{fn();}catch(e){ok(re.test(e.message), "message " + JSON.stringify(e.message) + " should match " + re);eq(e.kind, "where");return;}
  throw new Error("expected an error matching " + re);
}

/* fake, token-shaped strings (right prefix and length, never issued by GitHub) */
var FAKE_CLASSIC = "ghp_" + "TESTTESTTESTTESTTESTTESTTESTTESTTEST";
var FAKE_FINE = "github_pat_" + "11TEST0000000000000000_TESTtestTESTtestTESTtestTESTtestTESTtestTESTtestTESTtestTEST";
var HOME = "https://example.test/komunalka/";

console.log("login.test.js");

/* ---- parse ---- */
test("parse: owner and repo from the link", function(){
  deq(L.parse("#login?owner=Test-Owner&repo=test-data"), {owner:"Test-Owner", repo:"test-data", error:null, tokenSeen:false});
  deq(L.parse("#login?repo=test.data_2&owner=test-owner"), {owner:"test-owner", repo:"test.data_2", error:null, tokenSeen:false});
  deq(L.parse("#login&owner=test-owner&repo=r"), {owner:"test-owner", repo:"r", error:null, tokenSeen:false});
  deq(L.parse("#login?owner=%54est-owner&repo=test%2Ddata"), {owner:"Test-owner", repo:"test-data", error:null, tokenSeen:false});
});
test("parse: no repo -> komunalka-data; plain #login -> the empty login form", function(){
  deq(L.parse("#login?owner=test-owner"), {owner:"test-owner", repo:"komunalka-data", error:null, tokenSeen:false});
  deq(L.parse("#login"), {owner:"", repo:"", error:null, tokenSeen:false});
  deq(L.parse("#login?"), {owner:"", repo:"", error:null, tokenSeen:false});
  deq(L.parse("#login?repo=only-repo"), {owner:"", repo:"", error:null, tokenSeen:false});
});
test("parse: not a login link -> null", function(){
  ["", "#", "#month", "#settings", "#v=1j.abc", "#loginx?owner=a", "#xlogin?owner=a", "login?owner=a", null, undefined].forEach(function(h){
    eq(L.parse(h), null, String(h));
  });
});
test("parse: a token is never accepted from the link, only reported", function(){
  var links = [
    "#login?owner=test-owner&repo=test-data&token=" + FAKE_CLASSIC,
    "#login?owner=test-owner&repo=test-data&token=anything",
    "#login?token=" + FAKE_FINE + "&owner=test-owner&repo=test-data",
    "#login?owner=test-owner&repo=test-data&access_token=x",
    "#login?owner=test-owner&repo=test-data&password=x",
    "#login?owner=test-owner&repo=test-data&t=" + FAKE_CLASSIC,     // unknown key, token-shaped value
    "#login?owner=test-owner&repo=test-data&" + FAKE_CLASSIC,       // a bare token
    "#login?owner=test-owner&repo=test-data&x=" + encodeURIComponent(FAKE_FINE)
  ];
  links.forEach(function(h){
    var r = L.parse(h);
    eq(r.tokenSeen, true, h);
    eq(r.owner, "test-owner", h);eq(r.repo, "test-data", h);eq(r.error, null, h);
    deq(Object.keys(r).sort(), ["error", "owner", "repo", "tokenSeen"]);
    var all = JSON.stringify(r);
    ok(all.indexOf(FAKE_CLASSIC) < 0 && all.indexOf(FAKE_FINE) < 0 && all.indexOf("anything") < 0, "no token in the result: " + all);
  });
});
test("parse: a token put where owner or repo belongs is not used either", function(){
  [["#login?owner=" + FAKE_CLASSIC + "&repo=test-data"], ["#login?owner=test-owner&repo=" + FAKE_FINE]].forEach(function(c){
    var r = L.parse(c[0]);
    deq(r, {owner:"", repo:"", error:null, tokenSeen:true}, c[0]);
  });
  /* github_pat_… fits a repo name (letters, digits, «_»): it is still refused */
  ok(/^[A-Za-z0-9._-]{1,100}$/.test(FAKE_FINE), "the fake token really looks like a repo name");
  eq(L.parse("#login?owner=test-owner&repo=" + FAKE_FINE).repo, "");
});
test("parse: broken links give a readable error and no owner/repo", function(){
  [["#login?owner=bad owner&repo=r", /пошкоджене/], ["#login?owner=test-owner&repo=bad/repo", /пошкоджене/],
   ["#login?owner=-bad&repo=r", /Логін/], ["#login?owner=test-owner&repo=..", /репозиторію/],
   ["#login?owner=%E0%A4%A&repo=r", /кодування/], ["#login?owner=&repo=r", /пошкоджене/]].forEach(function(c){
    var r = L.parse(c[0]);
    ok(c[1].test(r.error || ""), c[0] + " -> " + r.error);
    eq(r.owner, "");eq(r.repo, "");
  });
});

/* ---- where: the «Сховище даних» field ---- */
test("where: login, @login, login/repo, a github.com link", function(){
  deq(L.where("test-owner"), {owner:"test-owner", repo:"komunalka-data"});
  deq(L.where("  @test-owner "), {owner:"test-owner", repo:"komunalka-data"});
  deq(L.where("test-owner", "other-data"), {owner:"test-owner", repo:"other-data"});
  deq(L.where("test-owner/test-data"), {owner:"test-owner", repo:"test-data"});
  deq(L.where("https://github.com/test-owner/test-data"), {owner:"test-owner", repo:"test-data"});
  deq(L.where("github.com/test-owner/test-data.git"), {owner:"test-owner", repo:"test-data"});
  deq(L.where("https://github.com/test-owner/test-data/"), {owner:"test-owner", repo:"test-data"});
});
test("where: readable errors; a token in the field is refused", function(){
  throwsRe(function(){L.where("");}, /Вкажіть сховище/);
  throwsRe(function(){L.where("a/b/c");}, /одну «\/»/);
  throwsRe(function(){L.where("не-латиниця");}, /Логін/);
  throwsRe(function(){L.where("owner-/repo");}, /Логін/);
  throwsRe(function(){L.where("test-owner/репо");}, /репозиторію/);
  throwsRe(function(){L.where(FAKE_CLASSIC);}, /токен/);
  throwsRe(function(){L.where("test-owner/" + FAKE_FINE);}, /токен/);
});
test("label: what the field shows and a password manager keeps", function(){
  eq(L.label("test-owner", "test-data"), "test-owner/test-data");
  eq(L.label("test-owner", ""), "test-owner/komunalka-data");
  eq(L.label("", "x"), "");
  deq(L.where(L.label("test-owner", "test-data")), {owner:"test-owner", repo:"test-data"});
});

/* ---- link ---- */
test("link: page URL + #login?owner=…&repo=…, round trip through parse", function(){
  var u = L.link(HOME, "test-owner", "test-data");
  eq(u, HOME + "#login?owner=test-owner&repo=test-data");
  eq(L.link(HOME + "#settings", "test-owner", "test-data"), u);
  var r = L.parse(u.slice(u.indexOf("#")));
  deq(r, {owner:"test-owner", repo:"test-data", error:null, tokenSeen:false});
  eq(L.link(HOME, "test-owner", ""), HOME + "#login?owner=test-owner&repo=komunalka-data");
});
test("link: never carries a token; invalid names throw", function(){
  assert.throws(function(){L.link(HOME, FAKE_CLASSIC, "r");});
  assert.throws(function(){L.link(HOME, "test-owner", FAKE_FINE);});
  assert.throws(function(){L.link(HOME, "bad owner", "r");});
  eq(L.link.length, 3, "only base, owner and repo go in");
  ok(!/token|password/i.test(L.link(HOME, "test-owner", "test-data")));
});
test("same: compares owner and repo, case-insensitive", function(){
  ok(L.same({owner:"Test-Owner", repo:"Test-Data"}, {owner:"test-owner", repo:"test-data"}));
  ok(!L.same({owner:"test-owner", repo:"a"}, {owner:"test-owner", repo:"b"}));
  ok(!L.same(null, {owner:"a", repo:"b"}));
});
test("looksLikeToken: GitHub token shapes only", function(){
  ok(L.looksLikeToken(FAKE_CLASSIC));ok(L.looksLikeToken(FAKE_FINE));ok(L.looksLikeToken("x " + FAKE_CLASSIC));
  ok(!L.looksLikeToken("test-owner"));ok(!L.looksLikeToken("komunalka-data"));ok(!L.looksLikeToken("ghp_short"));ok(!L.looksLikeToken(""));
});

/* ---- block hygiene ---- */
test("LOGIN block needs no DOM, window, location or storage", function(){
  var sandbox = {};
  var api = vm.runInNewContext("(" + lib.src.LOGIN + ")()", sandbox);
  eq(api.parse("#login?owner=test-owner").owner, "test-owner");
  deq(Object.keys(sandbox), []);
});

/* ---- run ---- */
tests.forEach(function(t){
  try{t.fn();passed++;console.log("  ok   " + t.name);}
  catch(e){failed++;console.log("  FAIL " + t.name + "\n       " + String(e && e.message || e).split("\n").join("\n       "));}
});
console.log("\n" + passed + " passed, " + failed + " failed");
process.exit(failed ? 1 : 0);
