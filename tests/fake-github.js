/* In-memory fake of the GitHub Contents API for one data.json, used by the tests through an injected fetch.
   srv.edit(fn) changes the file "from another device"; srv.beforePut runs before every PUT; srv.status forces an error reply. */
"use strict";

function b64wrap(s){return s.replace(/(.{60})/g, "$1\n");} // GitHub wraps base64 like this

function server(data){
  var srv = {n:1, sha:"sha1", text:JSON.stringify(data), log:[], status:null, beforePut:null};
  srv.json = function(){return JSON.parse(srv.text);};
  srv.edit = function(fn){var d = srv.json();fn(d);srv.text = JSON.stringify(d);srv.sha = "sha" + (++srv.n);};
  function reply(status, body){
    return Promise.resolve({ok:status >= 200 && status < 300, status:status,
      headers:{get:function(){return null;}}, json:function(){return Promise.resolve(body);}});
  }
  srv.fetch = function(url, opts){
    var req = {method:opts.method, url:url, auth:opts.headers.Authorization, body:opts.body ? JSON.parse(opts.body) : null};
    srv.log.push(req);
    if(srv.status)return reply(srv.status, {message:"test"});
    if(opts.method === "GET")return reply(200, {type:"file", encoding:"base64", sha:srv.sha, content:b64wrap(Buffer.from(srv.text, "utf8").toString("base64"))});
    if(srv.beforePut)srv.beforePut();
    if(req.body.sha !== srv.sha)return reply(409, {message:"data.json does not match " + req.body.sha});
    srv.text = Buffer.from(req.body.content, "base64").toString("utf8");
    srv.sha = "sha" + (++srv.n);
    return reply(200, {content:{sha:srv.sha}, commit:{message:req.body.message}});
  };
  return srv;
}
function methods(srv){return srv.log.map(function(r){return r.method;}).join(" ");}

module.exports = {server:server, methods:methods, b64wrap:b64wrap};
