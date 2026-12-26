// Inspect a single request in the isolated host. The socket has no upstream.
import { once } from 'node:events';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { box } from './box.mjs';
import { getCase } from './cases.mjs';
import { prepare, session } from './hosts.mjs';
import { payloadBytes } from './payload.mjs';
import { inspect } from './provider.mjs';
import { freeModel } from './meter.mjs';
import { arm, groups, matchesGroup } from './groups.mjs';
import { protocol } from './plan.mjs';

export async function probe(host, group, model = freeModel) {
  const native = group === 'native';
  if (!['pi', 'codex'].includes(host) || !((native && host === 'codex') || groups.includes(group)))
    throw Error('Invalid probe arm');
  const job = { host, group, protocol, ...arm(native ? '00' : group), model };
  const fixture = getCase('trace');
  const b = box();
  let client, bytes;
  const server = createServer(async (req, res) => {
    try {
      let raw = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 8e6) throw Error('oversize');
      }
      const body = JSON.parse(raw);
      const seen = inspect(body);
      if (
        body.model === model &&
        seen.role === 'main' &&
        seen.effort === 'low' &&
        (native ? !seen.workflow && !seen.state && !seen.guidance && seen.agents :
          matchesGroup(job, seen))
      )
        bytes = payloadBytes(body);
    } catch {
      bytes = undefined;
    }
    // End the host turn without generating an answer, a tool call or synthetic usage.
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end('{"error":{"message":"offline probe"}}');
  });
  try {
    const args = prepare(b, job, fixture.files, null);
    const launch = native ? (...input) => [...args(...input), '-c', 'agents.enabled=true'] : args;
    server.listen(b.socket);
    await once(server, 'listening');
    client = session(b, host, launch, AbortSignal.timeout(30000));
    try {
      await client.turn(fixture.prompt);
    } catch (e) {
      if (!bytes || e.message !== 'host-exit') throw e;
    }
    if (!bytes) throw Error('No valid probe request');
    return { host, group, model, bytes };
  } finally {
    client?.stop();
    server.closeAllConnections();
    server.close();
    b.dispose();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const host of ['pi', 'codex']) {
    const selected = host === 'codex' ? [...groups, 'native'] : groups;
    for (const group of selected) console.log(JSON.stringify(await probe(host, group, process.argv[2])));
  }
}
