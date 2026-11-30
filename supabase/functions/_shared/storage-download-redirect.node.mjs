// ARU-221: run by storage-download.test.ts in plain Node (`node --experimental-strip-types`), because Jest replaces
// the global fetch and URL with polyfills. It calls the real downloadObject() with the runtime's own fetch against two
// local servers (two origins) and prints what each server received as JSON. Not part of any deployed function.
import { createServer } from 'node:http';

import { downloadObject } from './storage-download.ts';

const KEY = 'sb_secret_SERVICE-KEY-do-not-leak';
const state = { code: 302, target: '' };
const projectHits = [];
const otherHits = [];
const seen = (req) => ({ url: req.url, apikey: req.headers.apikey ?? null, authorization: req.headers.authorization ?? null });

const project = createServer((req, res) => {
  projectHits.push(seen(req));
  if (req.url.startsWith('/storage/v1/object/')) {
    res.writeHead(state.code, { location: state.target });
    res.end();
  } else {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"users":["secret list"]}');
  }
});
const other = createServer((req, res) => {
  otherHits.push(seen(req));
  res.writeHead(200);
  res.end('stolen');
});
const listen = (server) =>
  new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));
const projectOrigin = await listen(project);
const otherOrigin = await listen(other);
const take = (hits) => hits.splice(0, hits.length);

const cases = [];
for (const code of [301, 302, 303, 307, 308]) {
  for (const [where, target] of [
    ['another origin', `${otherOrigin}/collect`],
    ['the same origin', '/auth/v1/admin/users'],
  ]) {
    Object.assign(state, { code, target });
    const logs = [];
    let outcome;
    try {
      const data = await downloadObject(
        { baseUrl: projectOrigin, key: KEY, fetch: (url, init) => fetch(url, init), log: (line) => logs.push(line) },
        'homework',
        'u/h/1.jpg',
      );
      outcome = { returned: data === null ? null : data.byteLength };
    } catch (e) {
      outcome = { error: String(e?.message ?? e) };
    }
    cases.push({ code, where, outcome, logs, project: take(projectHits), other: take(otherHits) });
  }
}

// Control: the same servers with fetch's default (follow), which is what the function did before ARU-221.
const headers = { authorization: `Bearer ${KEY}`, apikey: KEY };
Object.assign(state, { code: 302, target: `${otherOrigin}/collect` });
await (await fetch(`${projectOrigin}/storage/v1/object/homework/u/h/1.jpg`, { headers })).text();
const followedOther = { project: take(projectHits), other: take(otherHits) };
Object.assign(state, { code: 302, target: '/auth/v1/admin/users' });
await (await fetch(`${projectOrigin}/storage/v1/object/homework/u/h/1.jpg`, { headers })).text();
const followedSame = { project: take(projectHits), other: take(otherHits) };

project.close();
other.close();
project.closeAllConnections?.();
other.closeAllConnections?.();
console.log(JSON.stringify({ key: KEY, cases, control: { followedOther, followedSame } }));
