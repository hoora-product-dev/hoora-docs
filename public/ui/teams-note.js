/**
 * The line under a release about its send to everyone on Teams: still sending, who sent it,
 * when and how many it reached, or not sent yet. time formats a date for people to read.
 */
export function teamsNote(last, time) {
  const people = (n) => `${n} ${n === 1 ? 'person' : 'people'}`;
  if (!last) return 'Not sent on Teams yet.';
  if (last.sending)
    return `Sending on Teams… ${last.sending.done} of ${people(last.sending.total)}.`;
  const by = last.by ? ` by ${String(last.by).replace(/\s+/g, ' ')}` : '';
  const reach = Number.isInteger(last.delivered) ? ` · ${people(last.delivered)} received` : '';
  const missed = last.failed ? ` · ${last.failed} not delivered` : '';
  return `Sent on Teams${by} · ${time(last.at)}${reach}${missed}`;
}
