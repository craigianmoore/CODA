// Sign-in lockout rules, shared by admin and CET sign-in. Pure functions: they take and
// return the stored entry for one account, so there is no database code here.
//
// Why it is built this way: a plain "5 wrong PINs locks the account" lets anyone lock a
// real person out by guessing against their name. So wrong guesses are counted per account
// AND per network address, and the lock only applies to the address that was guessing.
//   - wrong tries 1-2 from an address: no delay
//   - try 3: wait 10 seconds, try 4: wait 30 seconds (a typo costs seconds, a bot gets slow)
//   - try 5 from the same address: that address is locked out of that account for 30 minutes
//   - 20 wrong tries across ALL addresses (someone spreading guesses around): the account is
//     locked for everyone for 30 minutes
// An admin can clear any lock early (Admin settings, Activity log).
export const LOCK_MS = 30 * 60 * 1000;
export const IP_LOCK_AFTER = 5;
export const ACCOUNT_LOCK_AFTER = 20;
const DELAY_MS = { 3: 10 * 1000, 4: 30 * 1000 };
const ipKey = (ip) => String(ip || "unknown").slice(0, 64);

// null when the caller may try; otherwise { until, scope: "account" | "ip" | "delay" }.
export function checkLock(entry, ip, now = Date.now()) {
  const e = entry || {};
  if ((e.lockedUntil || 0) > now) return { until: e.lockedUntil, scope: "account" };
  const me = (e.ips || {})[ipKey(ip)];
  if (me && (me.lockedUntil || 0) > now) return { until: me.lockedUntil, scope: "ip" };
  if (me && (me.delayUntil || 0) > now) return { until: me.delayUntil, scope: "delay" };
  return null;
}

// Returns { entry, locked: "ip" | "account" | null, until } after one wrong PIN.
export function recordFailure(entry, ip, now = Date.now()) {
  const e = { failCount: 0, lockedUntil: 0, ...(entry || {}) };
  const ips = {};
  for (const [k, v] of Object.entries(e.ips || {})) {
    if ((v.lockedUntil || 0) > now || (v.delayUntil || 0) > now || now - (v.last || 0) < LOCK_MS) ips[k] = v;
  }
  const k = ipKey(ip);
  const me = { failCount: 0, ...(ips[k] || {}) };
  if (me.last && now - me.last > LOCK_MS) me.failCount = 0;
  me.failCount += 1;
  me.last = now;
  me.delayUntil = 0;
  let locked = null, until = 0;
  if (me.failCount >= IP_LOCK_AFTER) { me.lockedUntil = now + LOCK_MS; me.failCount = 0; locked = "ip"; until = me.lockedUntil; }
  else if (DELAY_MS[me.failCount]) { me.delayUntil = now + DELAY_MS[me.failCount]; until = me.delayUntil; }
  ips[k] = me;
  if (e.lastFail && now - e.lastFail > LOCK_MS) e.failCount = 0;
  e.failCount += 1;
  e.lastFail = now;
  if (e.failCount >= ACCOUNT_LOCK_AFTER) { e.lockedUntil = now + LOCK_MS; e.failCount = 0; locked = "account"; until = e.lockedUntil; }
  e.ips = ips;
  return { entry: e, locked, until };
}

// A correct PIN clears the counters for that address and for the account.
export function recordSuccess(entry, ip) {
  if (!entry) return null;
  const e = { ...entry, failCount: 0 };
  const ips = { ...(e.ips || {}) };
  delete ips[ipKey(ip)];
  e.ips = ips;
  return e;
}

export function waitText(lock, now = Date.now()) {
  const s = Math.max(1, Math.ceil((lock.until - now) / 1000));
  if (lock.scope === "delay") return `Incorrect name or PIN. Please wait ${s} second${s === 1 ? "" : "s"} before trying again.`;
  const m = Math.ceil(s / 60);
  return `Too many incorrect attempts. Locked for ${m} more minute${m === 1 ? "" : "s"}. An admin can unlock you sooner.`;
}

// For the admin screen: is anything in this entry still locked?
export function activeLockInfo(entry, now = Date.now()) {
  const e = entry || {};
  const ips = Object.values(e.ips || {}).filter((v) => (v.lockedUntil || 0) > now);
  const account = (e.lockedUntil || 0) > now ? e.lockedUntil : 0;
  if (!account && !ips.length) return null;
  return { until: Math.max(account, ...ips.map((v) => v.lockedUntil || 0)), account: !!account, addresses: ips.length };
}
