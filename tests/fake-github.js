/* In-memory fake of the GitHub Contents API for one data.json, used by the tests through an injected fetch.
   server(data): the repo with data.json holding `data`; server() (no data): the repo without data.json.
   srv.edit(fn) changes the file "from another device" (srv.put(data) creates or replaces it); srv.beforePut runs before every PUT;
   srv.status forces an error reply; srv.repo = false: no such repo (or no access); srv.emptyRepo: an empty repo (no commits). */
"use strict";

function b64wrap(s){return s.replace(/(.{60})/g, "$1\n");} // GitHub wraps base64 like this

function server(data){
  var none = data === undefined;
  var srv = {n:1, sha:none ? null : "sha1", text:none ? null : JSON.stringify(data), log:[], status:null, beforePut:null, repo:true, emptyRepo:false};
  srv.json = function(){return JSON.parse(srv.text);};
  srv.edit = function(fn){var d = srv.json();fn(d);srv.text = JSON.stringify(d);srv.sha = "sha" + (++srv.n);};
  srv.put = function(d){srv.text = JSON.stringify(d);srv.sha = "sha" + (++srv.n);srv.emptyRepo = false;};
  function reply(status, body){
    return Promise.resolve({ok:status >= 200 && status < 300, status:status,
      headers:{get:function(){return null;}}, json:function(){return Promise.resolve(body);}});
  }
  srv.fetch = function(url, opts){
    var req = {method:opts.method, url:url, auth:opts.headers.Authorization, body:opts.body ? JSON.parse(opts.body) : null};
    srv.log.push(req);
    if(srv.status)return reply(srv.status, {message:"test"});
    if(!srv.repo)return reply(404, {message:"Not Found"});
    if(!/\/contents\//.test(url))return reply(opts.method === "GET" ? 200 : 405, {full_name:"test-owner/test-repo", private:true}); // the repo itself
    if(opts.method === "GET"){
      if(srv.text === null)return reply(404, {message:srv.emptyRepo ? "This repository is empty." : "Not Found"});
      return reply(200, {type:"file", encoding:"base64", sha:srv.sha, content:b64wrap(Buffer.from(srv.text, "utf8").toString("base64"))});
    }
    if(srv.beforePut)srv.beforePut();
    if(srv.text !== null && !req.body.sha)return reply(422, {message:"Invalid request.\n\n\"sha\" wasn't supplied."});
    if(req.body.sha !== (srv.text === null ? undefined : srv.sha))return reply(409, {message:"data.json does not match " + req.body.sha});
    srv.text = Buffer.from(req.body.content, "base64").toString("utf8");
    srv.sha = "sha" + (++srv.n);srv.emptyRepo = false;
    return reply(req.body.sha ? 200 : 201, {content:{sha:srv.sha}, commit:{message:req.body.message}});
  };
  return srv;
}
function methods(srv){return srv.log.map(function(r){return r.method;}).join(" ");}

module.exports = {server:server, methods:methods, b64wrap:b64wrap};
