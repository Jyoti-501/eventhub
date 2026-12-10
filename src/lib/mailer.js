// Confirmation email. With SMTP_* set it sends for real (Gmail SMTP, Mailtrap, Resend SMTP...);
// without them it just logs, so the app still works on a fresh clone.
const nodemailer = require('nodemailer');
const { fmtDate, fmtTime } = require('./time');

let transporter;
function getTransport() {
  if (transporter) return transporter;
  if (process.env.SMTP_HOST) {
    const port = Number(process.env.SMTP_PORT) || 587;
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST, port, secure: port === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
  } else {
    transporter = nodemailer.createTransport({ jsonTransport: true });
  }
  return transporter;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function sendRegistrationEmail({ to, name, event, ticketName, code, ticketUrl }) {
  const when = `${fmtDate(event.event_date)}, ${fmtTime(event.start_time)} - ${fmtTime(event.end_time)}`;
  const html = `
  <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#111827">
    <h2 style="color:#4f46e5">You're registered!</h2>
    <p>Hi ${esc(name)}, your registration for <strong>${esc(event.name)}</strong> is confirmed.</p>
    <table style="border-collapse:collapse;width:100%">
      <tr><td style="padding:6px 0;color:#6b7280">Registration ID</td><td><strong>${esc(code)}</strong></td></tr>
      <tr><td style="padding:6px 0;color:#6b7280">Ticket</td><td>${esc(ticketName)}</td></tr>
      <tr><td style="padding:6px 0;color:#6b7280">When</td><td>${esc(when)}</td></tr>
      <tr><td style="padding:6px 0;color:#6b7280">Where</td><td>${esc(event.mode === 'online' ? 'Online - ' : '')}${esc(event.venue || '')}</td></tr>
    </table>
    <p><a href="${esc(ticketUrl)}" style="background:#4f46e5;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">View your ticket (QR)</a></p>
    <p style="color:#6b7280;font-size:13px">Keep this email - show your Registration ID or QR code at the event.</p>
  </div>`;
  const text = `Hi ${name}, you're registered for ${event.name}.\nRegistration ID: ${code}\nTicket: ${ticketName}\nWhen: ${when}\nYour ticket: ${ticketUrl}`;

  const info = await getTransport().sendMail({
    from: process.env.MAIL_FROM || 'EventHub <no-reply@eventhub.local>',
    to, subject: `Registration confirmed: ${event.name}`, text, html,
  });
  if (!process.env.SMTP_HOST && process.env.NODE_ENV !== 'test') {
    console.log(`[mail] SMTP not configured - confirmation for ${to} (${code}) logged instead of sent.`);
  }
  return info;
}

module.exports = { sendRegistrationEmail };
