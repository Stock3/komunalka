/* Checks a data.json against schema v1 and prints every month's total per address, using the page's own CALC code.
   Usage: node tools/check-data.js <path to data.json>
   Output goes to the console only: never redirect it into this (public) repository.
   Exit code: 0 all good, 1 schema problems or months with errors, 2 bad usage or unreadable file. */
"use strict";
var fs = require("fs");
var blocks = require("./blocks");

var file = process.argv[2];
if(!file){
  console.error("Використання: node tools/check-data.js <шлях до data.json>");
  process.exit(2);
}

var data;
try{
  data = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
}catch(e){
  console.error("Не вдалося прочитати " + file + ": " + e.message);
  process.exit(2);
}

var lib = blocks.load(), CALC = lib.CALC, DATA = lib.DATA;
var bad = false;

var problems = DATA.validate(data);
if(problems.length){
  bad = true;
  console.log("Проблеми в даних (" + problems.length + "):");
  problems.forEach(function(p){console.log("  - " + p);});
}else console.log("Схема v1: проблем не знайдено.");

function pad(s, n){s = String(s);while(s.length < n)s = " " + s;return s;}

(Array.isArray(data.addresses) ? data.addresses : []).forEach(function(addr){
  if(!addr || typeof addr !== "object")return;
  var months = CALC.monthsOf(addr);
  var full = DATA.fullAddress(addr);
  console.log("\nАдреса «" + DATA.label(addr) + "»" + (full ? " (" + full + ")" : "") + (addr.archived ? " (архів)" : "") + ": місяців " + months.length +
    (months.length ? " (" + months[0] + " – " + months[months.length - 1] + ")" : ""));
  var year = null, yearSum = 0, yearFilled = 0, yearCount = 0;
  function closeYear(){
    if(year)console.log("  " + ("Разом за " + year) + pad(CALC.money(yearSum) + " грн", 22) + "   заповнено " + yearFilled + " з " + yearCount);
  }
  months.forEach(function(m){
    if(m.slice(0, 4) !== year){closeYear();year = m.slice(0, 4);yearSum = 0;yearFilled = 0;yearCount = 0;}
    var c = CALC.calcMonth(addr, m);
    yearCount++;
    if(c.total !== null){yearSum += c.total;yearFilled++;}
    if(c.status === CALC.STATUS.ERROR)bad = true;
    console.log("  " + m + pad(c.total !== null ? CALC.money(c.total) + " грн" : "—", 26) + "   " + c.status);
    c.issues.forEach(function(x){console.log("      " + (x.level === "warning" ? "увага: " : x.level === "error" ? "помилка: " : "бракує: ") + x.service + ": " + x.msg);});
  });
  closeYear();
});

process.exit(bad ? 1 : 0);
