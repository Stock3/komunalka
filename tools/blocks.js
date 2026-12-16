/* Extracts the CALC, DATA, ENTRY, SETTINGS, SHARE, HISTORY and LOGIN blocks from index.html so Node tests and tools run the exact code the page runs.
   Each block is marked by an opening and an END comment that must occur exactly once in index.html. */
"use strict";
var fs = require("fs");
var path = require("path");

var HTML = path.join(__dirname, "..", "index.html");

function count(s, sub){return s.split(sub).length - 1;}

/* Source text between the markers of block `name` (e.g. "CALC"). Throws if the markers are missing or repeated. */
function source(name, html){
  html = html || fs.readFileSync(HTML, "utf8");
  var open = "/*" + name + "*/", close = "/*END " + name + "*/";
  if(count(html, open) !== 1 || count(html, close) !== 1)throw new Error("index.html must contain exactly one " + open + " and one " + close);
  return html.slice(html.indexOf(open) + open.length, html.indexOf(close));
}

/* {CALC, DATA, ENTRY, SETTINGS, SHARE, HISTORY, LOGIN, src:{…}} evaluated from index.html */
function load(){
  var html = fs.readFileSync(HTML, "utf8");
  var src = {CALC:source("CALC", html), DATA:source("DATA", html), ENTRY:source("ENTRY", html), SETTINGS:source("SETTINGS", html), SHARE:source("SHARE", html), HISTORY:source("HISTORY", html),
    LOGIN:source("LOGIN", html)};
  var CALC = new Function("return (" + src.CALC + ")();")();
  var DATA = new Function("return (" + src.DATA + ");")()(CALC);
  var ENTRY = new Function("return (" + src.ENTRY + ");")()(CALC);
  var SETTINGS = new Function("return (" + src.SETTINGS + ");")()(CALC, DATA, ENTRY);
  var SHARE = new Function("return (" + src.SHARE + ");")()(CALC, DATA);
  var HISTORY = new Function("return (" + src.HISTORY + ");")()(CALC);
  var LOGIN = new Function("return (" + src.LOGIN + ")();")();
  return {CALC:CALC, DATA:DATA, ENTRY:ENTRY, SETTINGS:SETTINGS, SHARE:SHARE, HISTORY:HISTORY, LOGIN:LOGIN, src:src};
}

module.exports = {source:source, load:load};
