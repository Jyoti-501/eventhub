// All timestamps are stored in UTC. Dates the organizer types (event date, registration
// window) are plain calendar dates interpreted in the app's timezone (TZ_OFFSET_MIN,
// default +330 = India). One fixed offset keeps this dependency-free.
const OFFSET = Number(process.env.TZ_OFFSET_MIN ?? 330);

const pad = (n) => String(n).padStart(2, '0');
const toSqlUtc = (d) => d.toISOString().slice(0, 19).replace('T', ' ');

function todayLocal() {
  return new Date(Date.now() + OFFSET * 60000).toISOString().slice(0, 10);
}

function isValidYmd(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

// Start / end of a local calendar day expressed as UTC "YYYY-MM-DD HH:MM:SS" (for SQL filters).
function localDayStartUtc(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  return toSqlUtc(new Date(Date.UTC(y, m - 1, d) - OFFSET * 60000));
}
function localDayEndUtc(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  return toSqlUtc(new Date(Date.UTC(y, m - 1, d + 1) - OFFSET * 60000 - 1000));
}

function toLocalDate(sqlUtc) {
  const d = new Date(String(sqlUtc).replace(' ', 'T') + 'Z');
  return new Date(d.getTime() + OFFSET * 60000);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function fmtDate(ymd) {
  if (!isValidYmd(ymd)) return '';
  const [y, m, d] = ymd.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

function fmtTime(hhmm) {
  if (!/^\d{2}:\d{2}$/.test(hhmm || '')) return '';
  let [h, m] = hhmm.split(':').map(Number);
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${pad(m)} ${ap}`;
}

function fmtDateTime(sqlUtc) {
  if (!sqlUtc) return '';
  const l = toLocalDate(sqlUtc);
  return `${l.getUTCDate()} ${MONTHS[l.getUTCMonth()]} ${l.getUTCFullYear()}, ${fmtTime(
    `${pad(l.getUTCHours())}:${pad(l.getUTCMinutes())}`
  )}`;
}

function localYmd(sqlUtc) {
  return toLocalDate(sqlUtc).toISOString().slice(0, 10);
}

module.exports = {
  OFFSET, todayLocal, isValidYmd, localDayStartUtc, localDayEndUtc,
  fmtDate, fmtTime, fmtDateTime, localYmd,
};
